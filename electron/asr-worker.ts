/**
 * Nhận dạng giọng nói, chạy trong tiến trình riêng để app không bị đứng và bấm Dừng là tắt ngay.
 * Vào: âm thanh 16 kHz mono float32. Ra: từng đoạn kèm chữ, giờ từng từ và độ chắc chắn.
 */
import fs from 'node:fs';
import { pipeline } from 'node:stream/promises';
import { Transform } from 'node:stream';
import bz2 from 'unbzip2-stream';
import { extract } from 'tar-fs';
import { tidyViet, type Word } from '../src/core/words';
import { looksBroken, looksLooped, type Heard } from '../src/core/merge';

export interface AsrJob {
  addon: string; // đường dẫn sherpa-onnx.node
  pcm: string;
  vad: string;
  engine: 'parakeet' | 'cohere' | 'viet' | 'qwen';
  /** Các đoạn (ms) cần nghe kỹ, chỉ dùng cho cohere. */
  spans?: [number, number][];
  dir: string;
  langName: string; // tên tiếng Anh cho Qwen
  threads: number;
}
/** Việc giải nén cũng chạy ở đây vì nặng CPU cả phút. */
export interface UnzipJob { unzip: string; to: string }
export type AsrOut = { type: 'ready' } | { type: 'unzip'; p: number } | { type: 'part'; words: Word[]; span: [number, number]; p: number } | { type: 'heard'; heard: Heard[]; i: number; p: number } | { type: 'done' } | { type: 'error'; message: string };

const SR = 16000;
const port = (process as any).parentPort;
const send = (m: AsrOut) => (port ? port.postMessage(m) : process.send!(m));

/** Tìm các đoạn có tiếng người, rồi gom thành khối 6 đến 24 giây cắt ở chỗ lặng để mô hình có đủ ngữ cảnh. */
function chunks(a: any, j: AsrJob, read: (from: number, n: number) => Float32Array, total: number): [number, number][] {
  // Ngưỡng thấp và đoạn tối thiểu ngắn: thà nghe dư còn hơn bỏ sót câu thoại nhỏ
  const vad = a.createVoiceActivityDetector({ sileroVad: { model: './silero_vad.onnx', threshold: 0.3, minSilenceDuration: 0.25, minSpeechDuration: 0.12, maxSpeechDuration: 18, windowSize: 512 }, sampleRate: SR, numThreads: 1, provider: 'cpu', debug: 0 }, 60);
  const seg: [number, number][] = [];
  const drain = () => { while (!a.voiceActivityDetectorIsEmpty(vad)) { const s = a.voiceActivityDetectorFront(vad, false); seg.push([s.start, s.start + s.samples.length]); a.voiceActivityDetectorPop(vad); } };
  const STEP = 512 * 200;
  for (let at = 0; at < total; at += STEP) {
    const buf = read(at, Math.min(STEP, total - at));
    for (let i = 0; i + 512 <= buf.length; i += 512) a.voiceActivityDetectorAcceptWaveform(vad, buf.slice(i, i + 512));
    drain();
  }
  a.voiceActivityDetectorFlush(vad); drain();
  const out: [number, number][] = [];
  for (const [s, e] of seg) {
    const last = out[out.length - 1];
    if (last && s - last[1] < 1.2 * SR && e - last[0] < 24 * SR) last[1] = e; else out.push([s, e]);
  }
  return out.map(([s, e], i) => [
    Math.max(i ? (out[i - 1][1] + s) / 2 : 0, s - 0.35 * SR) | 0,
    Math.min(i + 1 < out.length ? (e + out[i + 1][0]) / 2 : total, e + 0.35 * SR) | 0,
  ]);
}

/**
 * Cắt liền mạch ở chỗ lặng nhất, không bỏ đoạn nào: phim có nhạc nền thì bộ dò tiếng người hay bỏ nhầm lời thoại.
 * Đoạn dài gần 24 giây cho mô hình nhiều ngữ cảnh.
 */
function windows(read: (from: number, n: number) => Float32Array, total: number): [number, number][] {
  const W = 24 * SR, out: [number, number][] = [];
  for (let a = 0; a < total; ) {
    let e = Math.min(total, a + W);
    if (e < total) {
      const lo = a + Math.floor(W * 0.6), x = read(lo, e - lo);
      let low = Infinity, at = e;
      for (let i = 0; i + 3200 < x.length; i += 800) { let q = 0; for (let k = 0; k < 3200; k++) q += x[i + k] ** 2; if (q < low) { low = q; at = lo + i + 1600; } }
      e = at;
    }
    out.push([a, e]); a = e;
  }
  return out;
}

function recognizer(j: AsrJob) {
  const f = (n: string) => `./${n}`;
  const base = { numThreads: j.threads, provider: 'cpu', debug: 0 };
  if (j.engine === 'parakeet') return { featConfig: { sampleRate: SR, featureDim: 80 }, modelConfig: { ...base, transducer: { encoder: f('encoder.int8.onnx'), decoder: f('decoder.int8.onnx'), joiner: f('joiner.int8.onnx') }, tokens: f('tokens.txt'), modelType: 'nemo_transducer' } };
  if (j.engine === 'cohere') return { featConfig: { sampleRate: SR, featureDim: 128 }, modelConfig: { ...base, cohereTranscribe: { encoder: f('encoder.int8.onnx'), decoder: f('decoder.int8.onnx'), language: 'en', usePunct: 1, useItn: 0 }, tokens: f('tokens.txt') } };
  if (j.engine === 'viet') return { featConfig: { sampleRate: SR, featureDim: 80 }, modelConfig: { ...base, transducer: { encoder: f('encoder-epoch-12-avg-8.int8.onnx'), decoder: f('decoder-epoch-12-avg-8.onnx'), joiner: f('joiner-epoch-12-avg-8.int8.onnx') }, tokens: f('tokens.txt') }, decodingMethod: 'modified_beam_search', maxActivePaths: 8 };
  return { featConfig: { sampleRate: SR, featureDim: 128 }, modelConfig: { ...base, qwen3Asr: { convFrontend: f('conv_frontend.onnx'), encoder: f('encoder.int8.onnx'), decoder: f('decoder.int8.onnx'), tokenizer: f('tokenizer'), maxTotalLen: 1024, maxNewTokens: 400, temperature: 1e-6, topP: 0.8, seed: 42, hotwords: '' }, tokens: '' } };
}

/** Ghép mảnh từ (token) thành từ hoàn chỉnh. */
function fromTokens(r: any, t0: number): Word[] {
  const out: Word[] = [];
  (r.tokens as string[]).forEach((tok, i) => {
    const s = t0 + r.timestamps[i] * 1000, e = s + (r.durations?.[i] ?? 0.1) * 1000, p = Math.exp(r.ys_log_probs?.[i] ?? 0);
    const w = out[out.length - 1], text = tok.replace(/^[ ▁]/, '');
    if (!text) return;
    if (w && !/^[ ▁]/.test(tok)) { w.t += text; if (/[\p{L}\p{N}]/u.test(text)) { w.e = e; w.p = Math.min(w.p, p); } } else out.push({ t: text, s, e, p });
  });
  return out;
}

/** Mô hình không cho giờ từng từ: rải chữ theo những lúc thật sự có tiếng trong đoạn. */
function spread(text: string, s: number, e: number, pcm: Float32Array, t0: number): Word[] {
  const spaced = text.trim().includes(' ') && !/[\u3040-\u30ff\u3400-\u9fff]/.test(text);
  const words = spaced ? text.trim().split(/\s+/) : text.trim().match(/[\p{L}\p{N}][^\p{L}\p{N}]*/gu) ?? [];
  if (!words.length) return [];
  const HOP = 160, a = Math.max(0, Math.round((s - t0) * 16)), b = Math.min(pcm.length, Math.round((e - t0) * 16)), lv: number[] = [];
  for (let i = a; i + HOP <= b; i += HOP) { let q = 0; for (let k = 0; k < HOP; k++) q += pcm[i + k] ** 2; lv.push(Math.sqrt(q / HOP)); }
  const sorted = [...lv].sort((x, y) => x - y), floor = sorted[Math.floor(sorted.length * 0.1)] ?? 0, top = sorted[Math.floor(sorted.length * 0.9)] ?? 1;
  const cum = [0];
  lv.forEach((v, i) => cum.push(cum[i] + (v > floor + (top - floor) * 0.18 ? 1 : 0.04)));
  const all = cum[cum.length - 1] || 1, w = words.map((x) => x.replace(/[^\p{L}\p{N}]/gu, '').length + 1), sum = w.reduce((x, y) => x + y, 0);
  let k = 0, acc = 0;
  const at = (q: number) => { while (k < cum.length - 1 && cum[k + 1] < q * all) k++; return s + k * 10; };
  return words.map((t, i) => { const ws = at(acc / sum); acc += w[i]; return { t, s: ws, e: Math.max(ws + 40, at(acc / sum)), p: 1, ...(spaced ? {} : { glue: true }) }; });
}

async function main(j: AsrJob) {
  const a = require(j.addon);
  // Thư viện nghe có thể không mở được đường dẫn có dấu trên Windows (C:\\Users\\Phương): vào hẳn thư mục mô hình, dùng tên tương đối
  if (!fs.existsSync(`${j.dir}/silero_vad.onnx`)) fs.copyFileSync(j.vad, `${j.dir}/silero_vad.onnx`);
  process.chdir(j.dir);
  const fd = fs.openSync(j.pcm, 'r'), total = Math.floor(fs.fstatSync(fd).size / 4);
  const read = (from: number, n: number) => { const f = new Float32Array(n); fs.readSync(fd, new Uint8Array(f.buffer), 0, n * 4, from * 4); return f; };
  const rec = a.createOfflineRecognizer(recognizer(j));
  if (!rec) throw new Error('Không nạp được mô hình. Xóa mô hình rồi tải lại.');
  send({ type: 'ready' });
  const decode = (x: Float32Array) => {
    const s = a.createOfflineStream(rec);
    if (j.engine === 'qwen' && j.langName) a.offlineStreamSetOption(s, 'language', j.langName);
    a.acceptWaveformOffline(s, { samples: x, sampleRate: SR });
    a.decodeOfflineStream(rec, s);
    return JSON.parse(a.getOfflineStreamResultAsJson(s));
  };
  const halves = (x: Float32Array) => {
    let cut = x.length >> 1, low = Infinity;
    for (let i = Math.floor(x.length * 0.3); i < x.length * 0.7; i += 800) { let q = 0; for (let k = 0; k < 1600; k++) q += x[i + k] ** 2; if (q < low) { low = q; cut = i + 800; } }
    return cut;
  };
  const hear = (x: Float32Array, t0: number): Word[] => {
    const ms = (x.length / SR) * 1000, r = decode(x);
    if (j.engine === 'parakeet') return fromTokens(r, t0);
    if (j.engine === 'viet') return tidyViet(fromTokens(r, t0), t0);
    const text = String(r.text ?? '').trim();
    // Mô hình đôi khi trả rỗng hoặc trả nhầm chữ điều khiển với đoạn dài: chia đôi ở chỗ lặng nhất rồi nghe lại
    if ((!text || /^language\b/i.test(text)) && ms > 5000) {
      const cut = halves(x);
      return [...hear(x.slice(0, cut), t0), ...hear(x.slice(cut), t0 + (cut / SR) * 1000)];
    }
    return /^language\b/i.test(text) ? [] : spread(text, t0, t0 + ms, x, t0);
  };
  /** Nghe kỹ: thoại nhanh làm câu trả lời bị cụt hoặc lặp, khi đó nghe lại từng nửa. */
  const careful = (x: Float32Array, t0: number, depth = 0): Heard[] => {
    const ms = (x.length / SR) * 1000;
    let text = String(decode(x).text ?? '').trim();
    if (looksBroken(text)) {
      // Hạn mức chữ tính theo độ dài đoạn: nối thêm khoảng lặng là được viết dài hơn
      const pad = new Float32Array(x.length + 12 * SR);
      pad.set(x);
      const again = String(decode(pad).text ?? '').trim();
      if (!looksBroken(again)) text = again;
      else if (ms > 5000 && depth < 2) { const cut = halves(x); return [...careful(x.slice(0, cut), t0, depth + 1), ...careful(x.slice(cut), t0 + (cut / SR) * 1000, depth + 1)]; }
      else if (looksLooped(text)) text = ''; // chịu thua: để bản nháp lo đoạn này
    }
    return [{ s: t0, e: t0 + ms, text }];
  };
  if (j.engine === 'cohere') {
    const voice = chunks(a, j, read, total);
    for (const [i, [s, e]] of j.spans!.entries()) {
      const from = Math.round(s * 16), to = Math.min(total, Math.round(e * 16));
      // Đoạn chỉ có nhạc hay tiếng động: bỏ qua để không bịa ra lời
      const any = voice.some(([p, q]) => Math.min(q, to) - Math.max(p, from) > 0.8 * SR);
      send({ type: 'heard', heard: any ? careful(read(from, to - from), s) : [], i, p: (i + 1) / j.spans!.length });
    }
  } else
    for (const [from, to] of j.engine === 'parakeet' ? windows(read, total) : chunks(a, j, read, total))
      send({ type: 'part', words: hear(read(from, to - from), (from / SR) * 1000), span: [(from / SR) * 1000, (to / SR) * 1000], p: to / total });
  send({ type: 'done' });
}
async function unzip(j: UnzipJob) {
  const size = fs.statSync(j.unzip).size;
  let done = 0, last = 0;
  const meter = new Transform({ transform(b, _e, cb) { done += b.length; if (Date.now() - last > 250) { last = Date.now(); send({ type: 'unzip', p: done / size }); } cb(null, b); } });
  await pipeline(fs.createReadStream(j.unzip), meter, bz2(), extract(j.to, { strip: 1, ignore: (p) => p.includes('test_wavs') }));
  send({ type: 'done' });
}
const start = (j: AsrJob | UnzipJob) => ('unzip' in j ? unzip(j) : main(j)).then(() => setTimeout(() => process.exit(0), 200), (e) => { send({ type: 'error', message: e?.message ?? String(e) }); setTimeout(() => process.exit(1), 200); });
if (port) port.once('message', (e: any) => start(e.data)); else process.once('message', start as any);
