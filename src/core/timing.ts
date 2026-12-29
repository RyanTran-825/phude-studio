import { Cue } from './types';

const move = <T extends Cue>(c: T, f: (t: number) => number): T => {
  const start = Math.max(0, Math.round(f(c.start)));
  return { ...c, start, end: Math.max(start + 50, Math.round(f(c.end))) };
};

export const shift = <T extends Cue>(cues: T[], ms: number, pick: (c: T) => boolean = () => true): T[] =>
  cues.map((c) => (pick(c) ? move(c, (t) => t + ms) : c));

/**
 * Kéo giãn theo hai mốc: câu đang ở a1 phải về a2, câu đang ở b1 phải về b2.
 * Sửa được kiểu lệch tăng dần (đầu phim khớp, cuối phim lệch).
 */
export function twoPoint(a1: number, a2: number, b1: number, b2: number) {
  if (Math.abs(b1 - a1) < 1000) throw new Error('Hai mốc phải cách nhau ít nhất 1 giây.');
  const scale = (b2 - a2) / (b1 - a1);
  if (scale < 0.5 || scale > 2) throw new Error('Hai mốc này làm phụ đề co giãn quá nhiều. Kiểm tra lại từng mốc.');
  return { scale, offset: a2 - a1 * scale };
}

export const linear = <T extends Cue>(cues: T[], scale: number, offset: number): T[] =>
  cues.map((c) => move(c, (t) => t * scale + offset));

/** Cắt bớt đuôi câu trước nếu đè lên câu sau. */
export function fixOverlaps<T extends Cue>(cues: T[], minGap = 40): { cues: T[]; fixed: number } {
  const list = [...cues].sort((a, b) => a.start - b.start);
  let fixed = 0;
  for (let i = 0; i + 1 < list.length; i++) {
    const limit = list[i + 1].start - minGap;
    // Chỉ sửa khi thật sự đè nhau; hai câu chạm mép nhau là bình thường
    if (list[i].end > list[i + 1].start) {
      const end = Math.max(list[i].start + 100, limit);
      if (end < list[i].end) { list[i] = { ...list[i], end }; fixed++; }
    }
  }
  return { cues: list, fixed };
}

export const findOverlaps = (cues: Cue[]) => {
  const bad = new Set<string>();
  const s = [...cues].sort((a, b) => a.start - b.start);
  for (let i = 0; i + 1 < s.length; i++) if (s[i].end > s[i + 1].start) bad.add(s[i].id);
  return bad;
};

export const cps = (c: Cue) => (c.text.replace(/\s+/g, ' ').length * 1000) / Math.max(1, c.end - c.start);

/** Câu đang hiện tại thời điểm t (danh sách đã sắp theo start). */
export function activeAt<T extends Cue>(cues: T[], t: number): T[] {
  let lo = 0, hi = cues.length;
  while (lo < hi) { const m = (lo + hi) >> 1; if (cues[m].start <= t) lo = m + 1; else hi = m; }
  const out: T[] = [];
  for (let i = lo - 1; i >= 0 && i > lo - 12; i--) if (cues[i].end > t) out.unshift(cues[i]);
  return out;
}
