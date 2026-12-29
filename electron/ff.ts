import { app } from 'electron';
import { spawn, ChildProcess } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import type { VideoInfo } from '../src/core/types';

const exe = (n: string) => (process.platform === 'win32' ? `${n}.exe` : n);
export const ffmpegPath = () =>
  app.isPackaged ? path.join(process.resourcesPath, 'bin', exe('ffmpeg')) : (require('ffmpeg-static') as string);
export const ffprobePath = () =>
  app.isPackaged ? path.join(process.resourcesPath, 'bin', exe('ffprobe')) : (require('@ffprobe-installer/ffprobe').path as string);

export const running = new Set<ChildProcess>();

/** Chế độ cả thư mục: 'gentle' chỉ dùng CPU rảnh, 'full' vẫn dưới các ứng dụng đang dùng một bậc. */
export const pace: { mode: 'gentle' | 'full' | null } = { mode: null };
export const calm = (pid?: number) => {
  if (!pid || !pace.mode) return;
  try { os.setPriority(pid, pace.mode === 'gentle' ? os.constants.priority.PRIORITY_LOW : os.constants.priority.PRIORITY_BELOW_NORMAL); } catch { /* không đổi được thì chạy bình thường */ }
};

export class Cancelled extends Error { constructor() { super('Đã hủy'); } }

interface RunOpts { bin?: string; onOut?: (b: Buffer) => void; signal?: AbortSignal; cwd?: string }

/** Chạy ffmpeg/ffprobe; lỗi trả về kèm các dòng cuối của stderr để biết nguyên nhân thật. */
export function run(args: string[], o: RunOpts = {}): Promise<string> {
  return new Promise((resolve, reject) => {
    if (o.signal?.aborted) return reject(new Cancelled());
    const p = spawn(o.bin ?? ffmpegPath(), args, { windowsHide: true, cwd: o.cwd, stdio: ['ignore', 'pipe', 'pipe'] });
    running.add(p);
    calm(p.pid);
    let err = '';
    const out: Buffer[] = [];
    const kill = () => p.kill('SIGKILL');
    o.signal?.addEventListener('abort', kill, { once: true });
    p.stdout.on('data', (b: Buffer) => (o.onOut ? o.onOut(b) : out.push(b)));
    p.stderr.on('data', (b: Buffer) => (err = (err + b.toString()).slice(-6000)));
    p.on('error', (e) => { running.delete(p); reject(new Error(`Không chạy được ffmpeg: ${e.message}`)); });
    p.on('close', (code) => {
      running.delete(p);
      o.signal?.removeEventListener('abort', kill);
      if (o.signal?.aborted) reject(new Cancelled());
      else if (code === 0) resolve(Buffer.concat(out).toString('utf8'));
      else reject(new Error(err.trim().split('\n').slice(-4).join('\n') || `ffmpeg dừng với mã ${code}`));
    });
  });
}

const TEXT_SUBS = ['subrip', 'ass', 'ssa', 'webvtt', 'mov_text', 'text'];

export async function probe(file: string): Promise<VideoInfo> {
  const raw = await run(['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', file], { bin: ffprobePath() });
  const j = JSON.parse(raw);
  const v = j.streams.find((s: any) => s.codec_type === 'video' && !s.disposition?.attached_pic);
  if (!v) throw new Error('File này không có hình video.');
  const a = j.streams.find((s: any) => s.codec_type === 'audio');
  const rate = (r: string) => { const [n, d] = (r || '0/1').split('/').map(Number); return d ? n / d : 0; };
  const rot = Math.abs(Number(v.side_data_list?.find((s: any) => s.rotation != null)?.rotation ?? v.tags?.rotate ?? 0)) % 180;
  const sar = rate((v.sample_aspect_ratio || '1:1').replace(':', '/')) || 1;
  const w = Math.round((v.width * sar) / 2) * 2;
  const known = (s?: string) => (s && s !== 'unknown' && s !== 'reserved' ? s : undefined);
  return {
    path: file, name: path.basename(file), size: Number(j.format.size) || 0,
    duration: Math.round((Number(j.format.duration) || Number(v.duration) || 0) * 1000),
    width: rot === 90 ? v.height : w, height: rot === 90 ? w : v.height,
    anamorphic: Math.abs(sar - 1) > 0.005,
    fps: rate(v.avg_frame_rate) || rate(v.r_frame_rate), vcodec: v.codec_name, acodec: a?.codec_name ?? null,
    pixFmt: v.pix_fmt ?? '', bitDepth: /p(10|12)/.test(v.pix_fmt ?? '') ? 10 : 8,
    bitrate: Number(v.bit_rate) || Number(j.format.bit_rate) || 0,
    colorSpace: known(v.color_space), colorPrimaries: known(v.color_primaries),
    colorTransfer: known(v.color_transfer), colorRange: known(v.color_range),
    subs: j.streams.filter((s: any) => s.codec_type === 'subtitle').map((s: any, index: number) => ({
      index, codec: s.codec_name, lang: s.tags?.language, title: s.tags?.title, text: TEXT_SUBS.includes(s.codec_name),
    })),
  };
}

/** Một lượt đọc âm thanh: đỉnh sóng mỗi 10ms để vẽ, và năng lượng dải giọng nói mỗi 20ms để tự căn giờ. */
export async function analyzeAudio(file: string, durationMs: number, signal?: AbortSignal) {
  const RATE = 8000, STEP = 160;
  const n = Math.ceil(durationMs / 20) + 50;
  const energy = new Float32Array(n);
  const peaks = new Uint8Array(n * 2);
  let i = 0, sum = 0, cnt = 0, bin = 0, peak = 0, rest: Buffer = Buffer.alloc(0);
  await run(['-v', 'error', '-i', file, '-map', '0:a:0', '-af', 'aresample=async=1:first_pts=0,highpass=f=180,lowpass=f=3500',
    '-ac', '1', '-ar', String(RATE), '-f', 's16le', '-'], {
    signal,
    onOut: (b) => {
      const buf = rest.length ? Buffer.concat([rest, b]) : b;
      const len = buf.length - (buf.length % 2);
      for (let o = 0; o < len; o += 2) {
        const s = buf.readInt16LE(o) / 32768;
        sum += s * s;
        const a = Math.abs(s);
        if (a > peak) peak = a;
        cnt++; i++;
        if (i % (STEP / 2) === 0) { const k = i / (STEP / 2) - 1; if (k < peaks.length) peaks[k] = Math.min(255, Math.round(peak * 255)); peak = 0; }
        if (cnt === STEP) { if (bin < n) energy[bin] = Math.sqrt(sum / cnt); bin++; sum = 0; cnt = 0; }
      }
      rest = Buffer.from(buf.subarray(len));
    },
  });
  return { energy: energy.slice(0, Math.min(bin, n)), peaks: peaks.slice(0, Math.min(bin * 2, n * 2)), stepMs: 20, peakMs: 10 };
}
