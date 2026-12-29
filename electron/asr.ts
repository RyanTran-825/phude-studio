import { app, utilityProcess } from 'electron';
import { createWriteStream, existsSync, promises as fs } from 'node:fs';
import { pipeline } from 'node:stream/promises';
import { Transform } from 'node:stream';
import os from 'node:os';
import path from 'node:path';
import { calm, Cancelled, ffprobePath, pace, run } from './ff';
import type { AsrJob, AsrOut, UnzipJob } from './asr-worker';
import type { Word } from '../src/core/words';
import { mergeSpan } from '../src/core/merge';

export type Engine = AsrJob['engine'];
const BASE = 'https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/';
const MODELS: Record<Engine, { archive: string; zip: number; disk: number; files: string[] }> = {
  parakeet: { archive: 'sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8', zip: 488, disk: 672, files: ['encoder.int8.onnx', 'encoder.int8.weights', 'decoder.int8.onnx', 'joiner.int8.onnx', 'tokens.txt'] },
  cohere: { archive: 'sherpa-onnx-cohere-transcribe-14-lang-int8-2026-04-01', zip: 1700, disk: 2889, files: ['encoder.int8.onnx', 'encoder.int8.onnx.data', 'decoder.int8.onnx', 'tokens.txt'] },
  viet: { archive: 'sherpa-onnx-zipformer-vi-int8-2025-04-20', zip: 60, disk: 77, files: ['encoder-epoch-12-avg-8.int8.onnx', 'decoder-epoch-12-avg-8.onnx', 'joiner-epoch-12-avg-8.int8.onnx', 'tokens.txt'] },
  qwen: { archive: 'sherpa-onnx-qwen3-asr-0.6B-int8-2026-03-25', zip: 879, disk: 990, files: ['conv_frontend.onnx', 'encoder.int8.onnx', 'decoder.int8.onnx', 'tokenizer'] },
};

const MB = 1048576;
const settings = () => path.join(app.getPath('userData'), 'settings.json');
const readSettings = async () => JSON.parse(await fs.readFile(settings(), 'utf8').catch(() => '{}'));
export const freeOf = async (dir: string): Promise<number> => {
  for (let d = dir; ; d = path.dirname(d)) {
    try { const s = await fs.statfs(d); return Math.floor((s.bavail * s.bsize) / MB); } catch { if (path.dirname(d) === d) return 0; }
  }
};

/** Mô hình nặng: mặc định để cạnh dữ liệu app, nhưng ổ đó gần đầy thì chuyển sang ổ còn trống nhiều hơn. */
async function modelRoot(): Promise<string> {
  const s = await readSettings();
  if (s.modelDir) return s.modelDir;
  const home = path.join(app.getPath('userData'), 'models');
  if (process.platform !== 'win32' || (await freeOf(home)) > 8000) return home;
  let best = home, room = await freeOf(home);
  for (const d of 'DEFGH') {
    if (!existsSync(`${d}:\\`)) continue;
    const f = await freeOf(`${d}:\\`);
    if (f > room) { room = f; best = `${d}:\\PhuDe Studio\\models`; }
  }
  return best;
}
export async function setModelRoot(dir: string) {
  await fs.writeFile(settings(), JSON.stringify({ ...(await readSettings()), modelDir: path.join(dir, 'PhuDe Studio models') }));
}
async function modelInfo(engine: Engine) {
  const m = MODELS[engine], root = await modelRoot(), dir = path.join(root, m.archive);
  return { installed: m.files.every((f) => existsSync(path.join(dir, f))), root, dir, need: m.zip + m.disk, free: await freeOf(root) };
}
/** careful: tiếng Anh nghe hai lượt, cần thêm mô hình lớn. */
const enginesOf = (engine: Engine, careful: boolean): Engine[] => (careful && engine === 'parakeet' ? ['parakeet', 'cohere'] : [engine]);
export async function asrInfo(engine: Engine, careful: boolean) {
  const all = await Promise.all(enginesOf(engine, careful).map(async (e) => ({ ...(await modelInfo(e)), ...MODELS[e] })));
  const miss = all.filter((x) => !x.installed), sum = (a: typeof all, k: 'zip' | 'disk' | 'need') => a.reduce((t, x) => t + x[k], 0);
  return { installed: !miss.length, root: all[0].root, free: all[0].free, zip: sum(miss, 'zip'), need: sum(miss, 'need'), disk: sum(all, 'disk'), ram: os.totalmem() / 2 ** 30 };
}
export async function removeModel(engine: Engine, careful: boolean) { for (const e of enginesOf(engine, careful)) await fs.rm((await modelInfo(e)).dir, { recursive: true, force: true }); }

/** Tải có nối tiếp: rớt mạng hoặc bấm dừng thì lần sau tải tiếp từ chỗ cũ. */
async function download(engine: Engine, signal: AbortSignal, onP: (label: string, p: number) => void) {
  const m = MODELS[engine], info = await modelInfo(engine), zip = path.join(info.root, m.archive + '.part');
  await fs.mkdir(info.root, { recursive: true });
  let have = (await fs.stat(zip).catch(() => null))?.size ?? 0;
  if (info.free < info.need - have / MB + 300) throw new Error(`Ổ chứa mô hình chỉ còn trống ${(info.free / 1024).toFixed(1)} GB, cần khoảng ${((info.need + 300) / 1024).toFixed(1)} GB. Chọn chỗ lưu khác.`);
  for (let k = 0; ; k++) {
    try {
      const res = await fetch(`${BASE}${m.archive}.tar.bz2`, { signal, headers: have ? { Range: `bytes=${have}-` } : {} });
      if (res.status === 416) break; // đã đủ
      if (!res.ok || !res.body) throw new Error(`Máy chủ tải mô hình trả lỗi ${res.status}.`);
      if (have && res.status !== 206) have = 0;
      const total = have + Number(res.headers.get('content-length'));
      let last = 0;
      const meter = new Transform({ transform(b, _e, cb) { have += b.length; if (Date.now() - last > 250) { last = Date.now(); onP(`Đang tải mô hình nghe, ${Math.round(have / MB)}/${Math.round(total / MB)} MB`, have / total); } cb(null, b); } });
      await pipeline(res.body as any, meter, createWriteStream(zip, { flags: have ? 'a' : 'w' }), { signal });
      if (have >= total) break;
    } catch (e: any) {
      if (signal.aborted) throw new Cancelled();
      if (k >= 4) throw new Error(`Tải mô hình bị ngắt (${e?.message ?? e}). Bấm lại để tải tiếp từ chỗ dở.`);
      await new Promise((r) => setTimeout(r, 1500 * (k + 1)));
      have = (await fs.stat(zip).catch(() => null))?.size ?? 0;
    }
  }
  const tmp = info.dir + '.tmp';
  await fs.rm(tmp, { recursive: true, force: true }); await fs.mkdir(tmp, { recursive: true });
  try { await worker({ unzip: zip, to: tmp }, signal, (m) => { if (m.type === 'unzip') onP('Đang giải nén mô hình', m.p); }); }
  catch (e: any) {
    await fs.rm(tmp, { recursive: true, force: true });
    if (signal.aborted) throw new Cancelled();
    await fs.rm(zip, { force: true });
    throw new Error(`File mô hình tải về bị hỏng (${e?.message ?? e}). Bấm lại để tải mới.`);
  }
  await fs.rm(info.dir, { recursive: true, force: true });
  await fs.rename(tmp, info.dir);
  await fs.rm(zip, { force: true });
}

const addonPath = () => {
  if (app.isPackaged) return path.join(process.resourcesPath, 'bin', 'asr', 'sherpa-onnx.node');
  const plat = `sherpa-onnx-${process.platform === 'win32' ? 'win' : process.platform}-${process.arch}`;
  return path.join(app.getAppPath(), 'node_modules', plat, 'sherpa-onnx.node');
};
const vadPath = () => (app.isPackaged ? path.join(process.resourcesPath, 'bin', 'asr', 'silero_vad.onnx') : path.join(app.getAppPath(), 'resources', 'silero_vad.onnx'));

export async function transcribe(
  o: { video: string; duration: number; engine: Engine; careful: boolean; langName: string }, tmp: string, signal: AbortSignal,
  onP: (label: string, p: number) => void, onWords: (i: number, w: Word[]) => void,
) {
  for (const e of enginesOf(o.engine, o.careful)) if (!(await modelInfo(e)).installed) await download(e, signal, onP);
  const pcm = path.join(tmp, 'nghe.f32');
  const ch = Number((await run(['-v', 'error', '-select_streams', 'a:0', '-show_entries', 'stream=channels', '-of', 'csv=p=0', o.video], { bin: ffprobePath() })).trim().split(/\D/)[0]);
  // Phim 5.1/7.1 để lời thoại ở loa giữa: lấy chủ yếu từ đó cho ít nhạc nền. Sau đó nâng đều chỗ nói nhỏ.
  const mix = ch >= 6 ? 'pan=mono|c0=0.7*FC+0.15*FL+0.15*FR,' : '';
  await run(['-v', 'error', '-y', '-progress', 'pipe:1', '-i', o.video, '-map', '0:a:0', '-af', `aresample=async=1:first_pts=0,${mix}dynaudnorm=f=300:g=11:p=0.8`, '-ac', '1', '-ar', '16000', '-f', 'f32le', pcm], {
    signal, onOut: (b) => { const m = /out_time_us=(\d+)/.exec(b.toString()); if (m) onP('Đang tách tiếng khỏi video', Math.min(1, +m[1] / 1000 / o.duration)); },
  });
  const job: AsrJob = { addon: addonPath(), pcm, vad: vadPath(), engine: o.engine, dir: (await modelInfo(o.engine)).dir, langName: o.langName, threads: Math.max(pace.mode === 'gentle' ? 1 : 2, Math.min(8, Math.ceil(os.cpus().length / (pace.mode === 'gentle' ? 4 : 2)))) };
  onP('Đang nạp mô hình nghe', 0);
  const two = o.careful && o.engine === 'parakeet', draft: Word[][] = [], spans: [number, number][] = [];
  await worker(job, signal, (m) => {
    if (m.type !== 'part') return;
    onWords(draft.length, m.words); draft.push(m.words); spans.push(m.span);
    onP(two ? 'Nghe lượt 1, lấy giờ và bản nháp' : 'Đang nghe', m.p);
  });
  if (!two) return;
  // Mỗi lượt một tiến trình riêng để hai mô hình không chiếm RAM cùng lúc
  onP('Đang nạp mô hình nghe kỹ', 0);
  try {
    await worker({ ...job, engine: 'cohere', dir: (await modelInfo('cohere')).dir, spans }, signal, (m) => {
      if (m.type !== 'heard') return;
      if (m.heard.length) onWords(m.i, mergeSpan(draft[m.i], m.heard));
      onP('Nghe lượt 2, sửa lại cho chính xác', m.p);
    });
  } catch (e: any) {
    if (e instanceof Cancelled) throw e;
    throw new Error(`Lượt nghe kỹ bị lỗi, đang giữ bản nghe lượt 1. ${e?.message ?? e}`);
  }
}

/** Chạy một việc nặng trong tiến trình riêng; hủy là tắt hẳn tiến trình đó. */
function worker(job: AsrJob | UnzipJob, signal: AbortSignal, onMsg: (m: AsrOut) => void) {
  return new Promise<void>((resolve, reject) => {
    if (signal.aborted) return reject(new Cancelled());
    const child = utilityProcess.fork(path.join(__dirname, 'asr-worker.cjs'), [], { serviceName: 'Nhận dạng giọng nói', env: { ...process.env, ...(process.platform === 'linux' ? { LD_LIBRARY_PATH: path.dirname(addonPath()) } : {}) } });
    let result: Error | null | undefined;
    const quit = () => child.kill(), stop = () => { result = new Cancelled(); child.kill(); };
    signal.addEventListener('abort', stop);
    app.once('before-quit', quit);
    child.on('spawn', () => { calm(child.pid); child.postMessage(job); });
    child.on('message', (m: AsrOut) => {
      if (m.type === 'done') { result = null; child.kill(); } else if (m.type === 'error') { result = new Error(m.message); child.kill(); } else onMsg(m);
    });
    // Chờ tiến trình tắt hẳn rồi mới đi tiếp, để Windows nhả các file đang mở
    child.on('exit', (code) => {
      app.off('before-quit', quit); signal.removeEventListener('abort', stop);
      if (result === null) resolve(); else reject(result ?? new Error(`Bộ nghe dừng đột ngột (mã ${code}). Có thể máy thiếu RAM: đóng bớt ứng dụng rồi thử lại.`));
    });
  });
}
