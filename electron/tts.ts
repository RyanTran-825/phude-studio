import { MsEdgeTTS, OUTPUT_FORMAT } from 'msedge-tts';
import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { Cancelled, run, ffprobePath } from './ff';
import type { DubClip } from '../src/core/types';

export interface TtsItem { key: string; text: string; voice: string; rate: number; pitch: number }

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const signed = (n: number, u: string) => `${n >= 0 ? '+' : ''}${n}${u}`;

/** Giữ một kết nối cho mỗi giọng để không phải bắt tay lại từng câu. */
class Edge {
  private conn = new Map<string, MsEdgeTTS>();
  async speak(it: TtsItem): Promise<Buffer> {
    let t = this.conn.get(it.voice);
    if (!t) {
      t = new MsEdgeTTS({ connectionTimeoutMs: 15000, synthesisTimeoutMs: 30000 });
      await t.setMetadata(it.voice, OUTPUT_FORMAT.AUDIO_24KHZ_96KBITRATE_MONO_MP3);
      this.conn.set(it.voice, t);
    }
    const { audioStream } = t.toStream(esc(it.text), { rate: signed(it.rate, '%'), pitch: signed(it.pitch, 'Hz') } as any);
    const parts: Buffer[] = [];
    for await (const b of audioStream) parts.push(b as Buffer);
    const out = Buffer.concat(parts);
    if (!out.length) throw new Error('Máy chủ giọng đọc không trả âm thanh.');
    return out;
  }
  reset(voice?: string) {
    for (const [v, t] of this.conn) if (!voice || v === voice) { try { t.close(); } catch { /* đã đóng */ } this.conn.delete(v); }
  }
}

async function googleSpeak(it: TtsItem, signal: AbortSignal): Promise<Buffer> {
  const lang = it.voice.slice('google:'.length);
  const chunks: string[] = [];
  let cur = '';
  for (const w of it.text.split(' ')) { if ((cur + ' ' + w).length > 180) { chunks.push(cur); cur = w; } else cur = cur ? cur + ' ' + w : w; }
  chunks.push(cur);
  const parts: Buffer[] = [];
  for (const c of chunks.filter(Boolean)) {
    const q = new URLSearchParams({ ie: 'UTF-8', client: 'tw-ob', tl: lang, q: c });
    const r = await fetch(`https://translate.google.com/translate_tts?${q}`, { signal: AbortSignal.any([signal, AbortSignal.timeout(30000)]) });
    if (!r.ok) throw new Error(`Google trả lỗi ${r.status}`);
    parts.push(Buffer.from(await r.arrayBuffer()));
  }
  return Buffer.concat(parts);
}

export async function synthesize(
  items: TtsItem[], dir: string, signal: AbortSignal,
  onClip: (c: DubClip) => void, onFail: (key: string, msg: string) => void,
) {
  await fs.mkdir(dir, { recursive: true });
  const queue = [...items];
  let failsInRow = 0, stop: Error | null = null;
  const worker = async () => {
    const edge = new Edge();
    try {
      for (let it = queue.shift(); it && !stop; it = queue.shift()) {
        if (signal.aborted) throw new Cancelled();
        const id = idOf(it.key);
        const wav = path.join(dir, id + '.wav');
        try {
          if (!(await fs.stat(wav).catch(() => null))) {
            const raw = path.join(dir, id + '.mp3');
            for (let k = 0; ; k++) {
              try {
                await fs.writeFile(raw, it.voice.startsWith('google:') ? await googleSpeak(it, signal) : await edge.speak(it));
                break;
              } catch (e) {
                edge.reset(it.voice);
                if (k >= 2 || signal.aborted) throw e;
                await new Promise((r) => setTimeout(r, 800 * (k + 1)));
              }
            }
            // Cắt khoảng lặng đầu/cuối: máy chủ thường chèn gần 1 giây im lặng làm sai phép tính thời lượng
            const trim = 'silenceremove=start_periods=1:start_threshold=-50dB:start_silence=0.03';
            const speed = it.voice.startsWith('google:') && it.rate ? `,atempo=${Math.min(2, Math.max(0.5, 1 + it.rate / 100))}` : '';
            const tmp = path.join(dir, id + '.tmp.wav');
            await run(['-v', 'error', '-y', '-i', raw, '-af', `${trim},areverse,${trim},areverse${speed}`, '-ac', '1', '-ar', '48000', '-c:a', 'pcm_s16le', tmp], { signal });
            await fs.rename(tmp, wav);
            await fs.rm(raw, { force: true });
          }
          const d = await measure(wav);
          if (!(d > 0.05)) { await fs.rm(wav, { force: true }); throw new Error('Đoạn đọc rỗng.'); }
          onClip({ key: it.key, file: wav, duration: Math.round(d * 1000) });
          failsInRow = 0;
        } catch (e: any) {
          if (signal.aborted) throw new Cancelled();
          onFail(it.key, e?.message ?? String(e));
          if (++failsInRow >= 5) stop = new Error(`Không gọi được dịch vụ giọng đọc: ${e?.message ?? e}. Kiểm tra mạng, hoặc đổi sang giọng Google.`);
        }
      }
    } finally { edge.reset(); }
  };
  await Promise.all(Array.from({ length: Math.min(4, items.length) }, worker));
  if (stop) throw stop;
}

const idOf = (key: string) => createHash('sha1').update(key).digest('hex');
const measure = async (wav: string) => Number(await run(['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', wav], { bin: ffprobePath() }));

/** Những câu đã đọc trước đây, để mở lại dự án là nghe được ngay. */
export async function cachedClips(keys: string[], dir: string): Promise<DubClip[]> {
  const out: DubClip[] = [];
  for (const key of new Set(keys)) {
    const file = path.join(dir, idOf(key) + '.wav');
    const st = await fs.stat(file).catch(() => null);
    // WAV 48 kHz 16 bit mono: suy thẳng thời lượng từ kích thước, khỏi gọi ffprobe hàng nghìn lần
    if (st && st.size > 5000) out.push({ key, file, duration: Math.round((st.size - 78) / 96) });
  }
  return out;
}

export async function listVoices() {
  const v = await new MsEdgeTTS().getVoices();
  return v.map((x) => ({ id: x.ShortName, locale: x.Locale, gender: x.Gender }));
}
