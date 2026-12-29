import { promises as fs } from 'node:fs';
import path from 'node:path';
import { run } from './ff';
import { duckGain } from '../src/core/dub';
import type { DubSettings, VideoInfo } from '../src/core/types';

export type Encoder = 'cpu' | 'nvenc' | 'qsv' | 'amf';
export interface ExportJob {
  video: VideoInfo;
  output: string;
  /** burn: in chữ vào hình. soft: nhúng phụ đề bật/tắt được, hình giữ nguyên từng bit. none: chỉ thay tiếng. */
  mode: 'burn' | 'soft' | 'none';
  codec: 'h264' | 'hevc';
  crf: number;
  encoder: Encoder;
  /** burn */
  frames?: { file: string; start: number; end: number }[];
  overlay?: { x: number; y: number };
  /** soft */
  subs?: { srt: string; lang: string; title: string }[];
  dub?: { slots: { file: string; start: number; end: number; rate: number }[]; settings: DubSettings; keepOriginal: boolean } | null;
}

const RATE = 48000, GAIN_RATE = 2000;

function wavHeader(bytes: number, rate: number) {
  const h = Buffer.alloc(44), n = Math.min(bytes, 0xffffffff - 44);
  h.write('RIFF', 0); h.writeUInt32LE(n + 36, 4); h.write('WAVEfmt ', 8);
  h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22);
  h.writeUInt32LE(rate, 24); h.writeUInt32LE(rate * 2, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34);
  h.write('data', 36); h.writeUInt32LE(n, 40);
  return h;
}

/** Ghi thẳng từng câu đọc vào đúng vị trí trong file WAV, nên phim dài cũng không tốn RAM. */
export async function buildDubTrack(dub: NonNullable<ExportJob['dub']>, duration: number, out: string, tmp: string, signal: AbortSignal, onP?: (p: number) => void) {
  const total = Math.ceil(((duration + 500) / 1000) * RATE) * 2;
  const f = await fs.open(out, 'w');
  try {
    await f.write(wavHeader(total, RATE), 0, 44, 0);
    await f.truncate(44 + total);
    for (let i = 0; i < dub.slots.length; i++) {
      const s = dub.slots[i];
      const raw = path.join(tmp, 'clip.raw');
      await run(['-v', 'error', '-y', '-i', s.file, ...(s.rate > 1.005 ? ['-af', `atempo=${s.rate.toFixed(4)}`] : []),
        '-ac', '1', '-ar', String(RATE), '-f', 's16le', raw], { signal });
      const pcm = await fs.readFile(raw);
      const at = Math.round((s.start / 1000) * RATE) * 2;
      const len = Math.min(pcm.length, total - at);
      if (len > 0) await f.write(pcm, 0, len, 44 + at);
      onP?.((i + 1) / dub.slots.length);
    }
  } finally { await f.close(); }
}

async function buildGain(dub: NonNullable<ExportJob['dub']>, duration: number, out: string) {
  const n = Math.ceil(((duration + 3000) / 1000) * GAIN_RATE);
  const b = Buffer.alloc(n * 2);
  for (let i = 0; i < n; i++) b.writeInt16LE(Math.round(duckGain(dub.slots, (i * 1000) / GAIN_RATE, dub.settings) * 32767), i * 2);
  await fs.writeFile(out, Buffer.concat([wavHeader(b.length, GAIN_RATE), b]));
}

const MP4_AUDIO = ['aac', 'mp3', 'ac3', 'eac3', 'alac', 'opus'];

function videoArgs(j: ExportJob, ten: boolean): string[] {
  const q = String(j.crf), hevc = j.codec === 'hevc';
  const pix = ten ? 'yuv420p10le' : 'yuv420p';
  const hw = ten ? 'p010le' : 'yuv420p';
  const color = [
    ...(j.video.colorSpace ? ['-colorspace', j.video.colorSpace] : []),
    ...(j.video.colorPrimaries ? ['-color_primaries', j.video.colorPrimaries] : []),
    ...(j.video.colorTransfer ? ['-color_trc', j.video.colorTransfer] : []),
    ...(j.video.colorRange ? ['-color_range', j.video.colorRange] : []),
  ];
  const enc: Record<Encoder, string[]> = {
    cpu: ['-c:v', hevc ? 'libx265' : 'libx264', '-preset', hevc ? 'fast' : 'medium', '-crf', q, '-pix_fmt', pix],
    nvenc: ['-c:v', `${j.codec}_nvenc`, '-preset', 'p6', '-tune', 'hq', '-rc', 'vbr', '-cq', q, '-b:v', '0', '-pix_fmt', hw],
    qsv: ['-c:v', `${j.codec}_qsv`, '-preset', 'slow', '-global_quality', q, '-pix_fmt', ten ? 'p010le' : 'nv12'],
    amf: ['-c:v', `${j.codec}_amf`, '-quality', 'quality', '-rc', 'cqp', '-qp_i', q, '-qp_p', q, '-pix_fmt', ten ? 'p010le' : 'nv12'],
  };
  return [...enc[j.encoder], ...(hevc ? ['-tag:v', 'hvc1'] : []), ...color, '-fps_mode', 'passthrough'];
}

export async function runExport(j: ExportJob, tmp: string, signal: AbortSignal, onProgress: (stage: string, p: number) => void) {
  if (path.resolve(j.output).toLowerCase() === path.resolve(j.video.path).toLowerCase())
    throw new Error('Không thể ghi đè lên chính video gốc. Chọn tên khác.');
  const ext = path.extname(j.output).toLowerCase(), mkv = ext === '.mkv';
  const inputs = ['-i', j.video.path];
  let count = 1;
  const filters: string[] = [], maps: string[] = [], codecs: string[] = [];
  const ten = j.video.bitDepth > 8 && (j.codec === 'hevc');

  if (j.mode === 'burn') {
    const list = ['ffconcat version 1.0'];
    for (const f of j.frames!) list.push(`file ${f.file}`, 'option framerate 1000', `duration ${((f.end - f.start) / 1000).toFixed(3)}`);
    // Không lặp lại ảnh cuối: overlay tự giữ ảnh cuối, còn ảnh nằm sau khung hình cuối sẽ làm video dư 1 khung
    const lf = path.join(tmp, 'list.ffconcat');
    await fs.writeFile(lf, list.join('\n'));
    inputs.push('-f', 'concat', '-safe', '0', '-i', lf);
    // Ảnh chữ là RGB; đổi sang YUV theo đúng ma trận màu của video, nếu không màu chữ sẽ lệch
    const cs = j.video.colorSpace;
    const m = cs?.startsWith('bt2020') ? 'bt2020' : cs === 'smpte170m' || cs === 'bt470bg' ? 'bt601' : cs === 'bt709' ? 'bt709' : j.video.height >= 720 ? 'bt709' : 'bt601';
    const range = j.video.colorRange === 'pc' ? 'pc' : 'tv';
    const base = j.video.anamorphic ? '[b]' : '[0:v:0]';
    if (j.video.anamorphic) filters.push(`[0:v:0]scale=${j.video.width}:${j.video.height}:flags=lanczos,setsar=1[b]`);
    filters.push(
      `[${count}:v]scale=out_color_matrix=${m}:out_range=${range},format=yuva420p${ten ? '10le' : ''}[s]`,
      `${base}[s]overlay=${j.overlay!.x}:${j.overlay!.y}:format=${ten ? 'yuv420p10' : 'yuv420'}:eof_action=repeat[v]`,
    );
    count++;
    maps.push('-map', '[v]');
    codecs.push(...videoArgs(j, ten));
  } else {
    maps.push('-map', '0:v:0');
    codecs.push('-c:v', 'copy');
  }

  const kept = j.video.acodec;
  const copyOk = mkv || (kept != null && MP4_AUDIO.includes(kept));
  if (j.dub && j.dub.slots.length) {
    const dubWav = path.join(tmp, 'dub.wav'), gainWav = path.join(tmp, 'gain.wav');
    await buildDubTrack(j.dub, j.video.duration, dubWav, tmp, signal, (p) => onProgress('Ghép giọng đọc', p));
    inputs.push('-i', dubWav);
    const d = count++;
    const voice = `[${d}:a]volume=${j.dub.settings.volume},pan=stereo|c0=c0|c1=c0,aformat=sample_fmts=fltp:sample_rates=${RATE}`;
    if (kept) {
      await buildGain(j.dub, j.video.duration, gainWav);
      inputs.push('-i', gainWav);
      const g = count++;
      filters.push(
        `[0:a:0]aresample=${RATE}:async=1:first_pts=0,aformat=sample_fmts=fltp:channel_layouts=stereo[o]`,
        `[${g}:a]aresample=${RATE},pan=stereo|c0=c0|c1=c0,aformat=sample_fmts=fltp:sample_rates=${RATE}[g]`,
        '[o][g]amultiply[od]', `${voice}[dv]`,
        '[od][dv]amix=inputs=2:normalize=0:duration=longest,alimiter=limit=0.97:level=0:latency=1[a]',
      );
    } else filters.push(`${voice}[a]`);
    maps.push('-map', '[a]');
    codecs.push('-c:a:0', 'aac', '-b:a:0', '256k', '-metadata:s:a:0', 'title=Thuyết minh', '-disposition:a:0', 'default');
    if (j.dub.keepOriginal && kept) {
      maps.push('-map', '0:a:0');
      codecs.push(...(copyOk ? ['-c:a:1', 'copy'] : ['-c:a:1', 'aac', '-b:a:1', '320k']), '-metadata:s:a:1', 'title=Tiếng gốc', '-disposition:a:1', '0');
    }
  } else if (kept) {
    maps.push('-map', '0:a');
    codecs.push(...(copyOk ? ['-c:a', 'copy'] : ['-c:a', 'aac', '-b:a', '320k']));
  }

  if (j.mode === 'soft') {
    for (const [k, s] of (j.subs ?? []).entries()) {
      const f = path.join(tmp, `sub${k}.srt`);
      await fs.writeFile(f, s.srt, 'utf8');
      inputs.push('-i', f);
      maps.push('-map', `${count++}:0`);
      codecs.push(`-metadata:s:s:${k}`, `language=${s.lang}`, `-metadata:s:s:${k}`, `title=${s.title}`, `-disposition:s:${k}`, k === 0 ? 'default' : '0');
    }
    codecs.push('-c:s', mkv ? 'srt' : 'mov_text');
  }

  const part = j.output.slice(0, -ext.length) + '.dang-xuat' + ext;
  const args = ['-v', 'error', '-y', '-nostdin', '-progress', 'pipe:1', ...inputs,
    ...(filters.length ? ['-filter_complex', filters.join(';')] : []), ...maps, ...codecs, '-map_metadata', '0',
    ...(j.dub ? ['-t', (j.video.duration / 1000).toFixed(3)] : []),
    ...(mkv ? [] : ['-movflags', '+faststart']), part];
  let buf = '';
  try {
    await run(args, {
      signal,
      onOut: (b) => {
        buf += b.toString();
        const m = [...buf.matchAll(/out_time_us=(\d+)/g)].pop();
        if (m) onProgress('Xuất video', Math.min(0.999, Number(m[1]) / 1000 / j.video.duration));
        buf = buf.slice(-400);
      },
    });
    await fs.rename(part, j.output);
  } catch (e) {
    await fs.rm(part, { force: true }).catch(() => {});
    throw e;
  }
  return { size: (await fs.stat(j.output)).size };
}

/** Thử mã hóa vài khung hình thật: có tên trong ffmpeg chưa chắc card trong máy chạy được. */
export async function detectEncoders(): Promise<Encoder[]> {
  const ok: Encoder[] = ['cpu'];
  for (const e of ['nvenc', 'qsv', 'amf'] as const) {
    try {
      await run(['-v', 'error', '-f', 'lavfi', '-i', 'color=black:s=640x360:d=0.2', '-c:v', `h264_${e}`, '-f', 'null', '-'], { signal: AbortSignal.timeout(8000) });
      ok.push(e);
    } catch { /* máy không có */ }
  }
  return ok;
}
