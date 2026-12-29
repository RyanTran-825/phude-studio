import { Cue, FitOptions, newId } from './types';
import { badness, breakLines, STRONG, weight } from './fit';

/** Một từ nghe được. p: độ chắc chắn 0..1. glue: tiếng không có dấu cách (Trung, Nhật). */
export interface Word { t: string; s: number; e: number; p: number; glue?: boolean }

const join = (w: Word[]) => w.map((x, i) => (i && !x.glue ? ' ' : '') + x.t).join('');

/** Mô hình tiếng Việt trả chữ HOA, không dấu câu, chỉ có giờ bắt đầu từ: viết lại thành câu, chấm câu ở chỗ nghỉ dài. */
export function tidyViet(words: Word[], t0: number): Word[] {
  const out = words.map((w) => ({ ...w, t: w.t.toLowerCase() }));
  // Từ đầu hay bị báo ngay mép đoạn, trong khi đoạn được nới thêm 0,35 giây trước tiếng nói
  if (out[0] && out[0].s < t0 + 100 && t0 > 0) out[0].s = Math.min(t0 + 270, (out[1]?.s ?? Infinity) - 60);
  out.forEach((w, i) => {
    const next = out[i + 1]?.s ?? Infinity;
    w.e = Math.max(w.s + 40, Math.min(next - 20, w.s + 380));
    const rest = next - w.s > 1000;
    if (!i || out[i - 1].t.endsWith('.')) w.t = w.t[0].toUpperCase() + w.t.slice(1);
    if (rest) w.t += '.';
  });
  return out;
}

/** Mô hình mắc kẹt đôi khi lặp mãi một cụm; giữ lại tối đa 3 lần. */
export function dropLoops(words: Word[]): Word[] {
  const key = (w: Word) => w.t.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
  const out: Word[] = [];
  for (const w of words) {
    out.push(w);
    for (let n = 1; n <= 8; n++) {
      if (out.length < n * 5) break;
      const tail = out.slice(-n).map(key).join(' ');
      if (tail.trim() && [1, 2, 3, 4].every((k) => out.slice(-n * (k + 1), -n * k).map(key).join(' ') === tail)) { out.splice(-n); break; }
    }
  }
  return out;
}

/**
 * Xếp các từ thành câu phụ đề: ngắt ở dấu câu và chỗ nghỉ hơi thật, vừa số dòng cho phép,
 * mỗi câu đủ lâu để đọc.
 */
export function cuesFromWords(raw: Word[], o: FitOptions): Cue[] {
  const words = dropLoops([...raw].sort((a, b) => a.s - b.s));
  const cap = o.maxLine * o.maxLines, out: Cue[] = [];
  // Im lặng hơn 1,2 giây chắc chắn là hai câu khác nhau
  let from = 0;
  for (let i = 1; i <= words.length; i++) {
    if (i < words.length && words[i].s - words[i - 1].e < 1200) continue;
    const w = words.slice(from, i), T = w.length;
    from = i;
    const cost = new Array<number>(T + 1).fill(Infinity), prev = new Array<number>(T + 1).fill(0);
    cost[0] = 0;
    for (let b = 1; b <= T; b++)
      for (let a = b - 1; a >= 0; a--) {
        const text = join(w.slice(a, b)), len = weight(text), ms = w[b - 1].e - w[a].s;
        if ((len > cap || ms > 9000) && a < b - 1) break;
        const over = Math.max(0, Math.max(...breakLines(text, o).map(weight)) - o.maxLine);
        let c = cost[a] + 0.8 + (over ? 2 + over * 1.5 : 0);
        if (ms > 6000) c += (ms - 6000) / 1000;
        if (ms < 900) c += (900 - ms) / 500;
        if (len < 10 && T > 3) c += (10 - len) * 0.08;
        // Hết câu ở giữa một lần hiện: chỉ nên khi hai câu ngắn nói liền nhau
        for (let k = a; k < b - 1; k++) { const gap = w[k + 1].s - w[k].e; if (STRONG.test(w[k].t)) c += 0.9 + gap / 400; else if (gap > 450) c += gap / 500; }
        if (b < T) { const gap = w[b].s - w[b - 1].e; c += badness(w[b - 1].t, w[b].t) * 1.2 - Math.min(1.6, gap / 350); }
        if (c < cost[b]) { cost[b] = c; prev[b] = a; }
      }
    const parts: [number, number][] = [];
    for (let b = T; b > 0; b = prev[b]) parts.unshift([prev[b], b]);
    for (const [a, b] of parts) {
      const g = w.slice(a, b);
      const unsure = g.filter((x) => x.p < 0.45 && /\p{L}[\p{L}'’]{3}/u.test(x.t)).map((x) => x.t.replace(/[.,!?…]+$/, ''));
      out.push({ id: newId(), start: Math.round(g[0].s), end: Math.round(g[g.length - 1].e), text: join(g), ...(unsure.length ? { unsure } : {}) });
    }
  }
  // Mô hình báo giờ trễ một nhịp nhỏ: hiện sớm hơn khoảng 80 ms
  out.forEach((c, i) => { c.start = Math.max(0, i ? out[i - 1].end : 0, c.start - 80); });
  // Nán lại một chút cho kịp đọc, không đè câu sau
  out.forEach((c, i) => {
    const next = out[i + 1]?.start ?? Infinity;
    const want = Math.max(c.end + 250, c.start + 900, c.start + (weight(c.text) / o.maxCps) * 1000);
    c.end = Math.round(Math.max(c.end, Math.min(want, c.end + 1500, next - o.minGap)));
    if (c.end > next) c.end = Math.max(c.start + 100, next - 1);
  });
  return out;
}
