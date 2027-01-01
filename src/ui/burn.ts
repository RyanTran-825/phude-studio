import { tx } from '../core/i18n';
import { Project, VideoInfo } from '../core/types';
import { drawBlocks, fontOf, segments } from '../core/draw';
import { call } from './native';
import type { Encoder } from '../../electron/export';

export const ENC: Record<Encoder, string> = { cpu: tx('CPU (đẹp nhất)'), nvenc: tx('Card NVIDIA (nhanh)'), qsv: tx('Intel Quick Sync (nhanh)'), amf: tx('Card AMD (nhanh)') };

/** Vẽ từng hình phụ đề bằng đúng hàm của khung xem trước, cắt sát vùng chữ rồi gửi cho ffmpeg ghép. */
export async function renderFrames(id: string, { src, dst, style, fit }: Pick<Project, 'src' | 'dst' | 'style' | 'fit'>, video: VideoInfo, stop: () => boolean, onP: (p: number) => void) {
  const W = video.width, H = video.height;
  const chars = [...new Set([...src, ...dst].map((c) => c.text + c.text.toLocaleUpperCase('vi')).join(''))].join('');
  await Promise.all([style.dst, style.src].map((s) => document.fonts.load(fontOf(s, 40), chars)));
  const segs = segments(src, dst, style, video.duration);
  const probe = new OffscreenCanvas(8, 8).getContext('2d')!;
  let x0 = W, y0 = H, x1 = 0, y1 = 0;
  const seen = new Map<string, string>();
  for (const s of segs) {
    if (seen.has(s.key)) continue;
    seen.set(s.key, '');
    const b = drawBlocks(probe, s.blocks, style, W, H, fit, true);
    if (b) { x0 = Math.min(x0, b.x); y0 = Math.min(y0, b.y); x1 = Math.max(x1, b.x + b.w); y1 = Math.max(y1, b.y + b.h); }
  }
  if (x1 <= x0) throw new Error(tx('Không có câu phụ đề nào để in lên video. Kiểm tra mục "Hiện trên video" trong thẻ Kiểu chữ.'));
  // Tọa độ chẵn để màu (lấy mẫu 4:2:0) không bị xê dịch nửa điểm ảnh
  const x = Math.max(0, Math.floor(x0 / 2) * 2), y = Math.max(0, Math.floor(y0 / 2) * 2);
  const w = Math.max(2, Math.ceil((Math.min(W, x1) - x) / 2) * 2), h = Math.max(2, Math.ceil((Math.min(H, y1) - y) / 2) * 2);
  const c = new OffscreenCanvas(w, h), g = c.getContext('2d')!;
  let n = 0;
  for (const s of segs) {
    if (seen.get(s.key)) continue;
    if (stop()) return null;
    g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, w, h); g.translate(-x, -y);
    drawBlocks(g, s.blocks, style, W, H, fit);
    const name = `${n++}.png`;
    await call('exportFrame', id, name, new Uint8Array(await (await c.convertToBlob({ type: 'image/png' })).arrayBuffer()));
    seen.set(s.key, name);
    if (n % 20 === 0) onP(n / seen.size);
  }
  return { frames: segs.map((s) => ({ file: seen.get(s.key)!, start: s.start, end: s.end })), overlay: { x, y } };
}
