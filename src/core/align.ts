import { Cue, DstCue, FitOptions, newId } from './types';
import { distribute, fitToSource, weight } from './fit';

export interface Incoming { text: string; start?: number; end?: number }
export interface AlignResult { dst: DstCue[]; oneToOne: boolean; untranslated: number; extra: number }

/**
 * Ghép bản dịch (SRT hoặc văn bản mỗi dòng một câu) vào phụ đề gốc.
 * Cùng số câu: ghép 1-1. Khác số câu: tìm cách ghép rẻ nhất, cho phép 1-2, 2-1, bỏ trống
 * (kiểu Gale-Church), dựa trên độ dài câu và mốc giờ nếu bản dịch có mốc giờ.
 */
export function alignTranslation(src: Cue[], inc: Incoming[], fit: FitOptions): AlignResult {
  const make = (texts: Incoming[], from: Cue[]): DstCue[] => {
    const start = from[0].start, end = Math.max(...from.map((c) => c.end));
    const t = distribute(start, end, texts.map((x) => x.text));
    return texts.map((x, k) => ({ id: newId(), start: t[k][0], end: t[k][1], text: x.text, srcIds: from.map((c) => c.id) }));
  };
  if (src.length === inc.length) {
    const dst = inc.flatMap((x, i) => (x.text.trim() ? make([x], [src[i]]) : []));
    return { dst: fitToSource(src, dst, fit), oneToOne: true, untranslated: src.length - dst.length, extra: 0 };
  }

  const n = src.length, m = inc.length;
  const sw = src.map((c) => weight(c.text)), iw = inc.map((c) => weight(c.text));
  const ratio = iw.reduce((a, b) => a + b, 0) / Math.max(1, sw.reduce((a, b) => a + b, 0));
  const timed = inc.every((x) => x.start != null && x.end != null);
  const moves: [number, number, number][] = [[1, 1, 0], [1, 2, 0.7], [2, 1, 0.7], [1, 3, 1.5], [3, 1, 1.5], [1, 0, 2.2], [0, 1, 2.2]];

  const cost = (i: number, j: number, a: number, b: number) => {
    if (!a || !b) return 0;
    let s = 0, d = 0;
    for (let k = 0; k < a; k++) s += sw[i + k];
    for (let k = 0; k < b; k++) d += iw[j + k];
    let c = Math.min(2, Math.abs(Math.log((d + 4) / (s * ratio + 4))));
    if (timed) {
      const gap = Math.abs(inc[j].start! - src[i].start) + Math.abs(inc[j + b - 1].end! - src[i + a - 1].end);
      c += Math.min(4, gap / 1000);
    }
    return c;
  };
  // Chỉ xét dải quanh đường chéo để phim dài vẫn chạy nhanh
  const band = Math.max(60, Math.abs(n - m) + 60);
  const W = m + 1;
  const best = new Float64Array((n + 1) * W).fill(Infinity);
  const prev = new Int8Array((n + 1) * W).fill(-1);
  best[0] = 0;
  for (let i = 0; i <= n; i++) {
    const mid = Math.round((i * m) / Math.max(1, n));
    for (let j = Math.max(0, mid - band); j <= Math.min(m, mid + band); j++) {
      const here = best[i * W + j];
      if (here === Infinity) continue;
      moves.forEach(([a, b, pen], k) => {
        if (i + a > n || j + b > m) return;
        const c = here + pen + cost(i, j, a, b), at = (i + a) * W + j + b;
        if (c < best[at]) { best[at] = c; prev[at] = k; }
      });
    }
  }
  const steps: [number, number, number, number][] = [];
  for (let i = n, j = m; i > 0 || j > 0;) {
    const mv = moves[prev[i * W + j]];
    i -= mv[0]; j -= mv[1];
    steps.unshift([i, j, mv[0], mv[1]]);
  }
  const dst: DstCue[] = [];
  let untranslated = 0, extra = 0;
  for (const [i, j, a, b] of steps) {
    if (!b) untranslated += a;
    else if (a) dst.push(...make(inc.slice(j, j + b), src.slice(i, i + a)));
    else {
      extra += b;
      const x = inc[j], last = dst[dst.length - 1];
      if (x.start != null && x.end != null) dst.push({ id: newId(), start: x.start, end: x.end, text: x.text, srcIds: [] });
      else if (last) last.text += ' ' + x.text;
      else if (src[0]) dst.push(...make([x], [src[0]]));
    }
  }
  dst.sort((x, y) => x.start - y.start);
  return { dst: fitToSource(src, dst, fit), oneToOne: false, untranslated, extra };
}
