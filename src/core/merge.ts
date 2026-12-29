import type { Word } from './words';

/** Bản nghe kỹ của một đoạn: chữ rất chuẩn nhưng không có giờ từng từ. */
export interface Heard { s: number; e: number; text: string }

const NUM: Record<string, string> = { zero: '0', one: '1', two: '2', three: '3', four: '4', five: '5', six: '6', seven: '7', eight: '8', nine: '9', ten: '10', okay: 'ok' };
const key = (t: string) => { const k = t.toLowerCase().replace(/’/g, "'").replace(/[^\p{L}\p{N}']/gu, ''); return NUM[k] ?? k; };
/** 0 = cùng một từ, 1 = khác hẳn. Từ gần giống (nghe nhầm một âm) vẫn đứng cùng chỗ. */
function diff(a: string, b: string): number {
  if (a === b) return 0;
  const m = a.length, n = b.length;
  if (!m || !n) return 1;
  let row = Array.from({ length: n + 1 }, (_, i) => i);
  for (let i = 1; i <= m; i++) { const r = [i]; for (let j = 1; j <= n; j++) r[j] = Math.min(row[j] + 1, r[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); row = r; }
  return row[n] / Math.max(m, n);
}

/** Đặt chữ của bản nghe kỹ lên giờ của bản nháp, và lấy lại câu mà bản nghe kỹ bỏ sót. */
export function mergeHeard(draft: Word[], heard: Heard): Word[] {
  const t = heard.text.trim().split(/\s+/).filter(Boolean), A = t.map(key), B = draft.map((w) => key(w.t)), I = A.length, J = B.length;
  if (!I) return draft;
  const D = Array.from({ length: I + 1 }, () => new Float64Array(J + 1));
  for (let i = 1; i <= I; i++) D[i][0] = i;
  for (let j = 1; j <= J; j++) D[0][j] = j;
  const cost = (i: number, j: number) => diff(A[i], B[j]) * 1.6;
  for (let i = 1; i <= I; i++) for (let j = 1; j <= J; j++) D[i][j] = Math.min(D[i - 1][j - 1] + cost(i - 1, j - 1), D[i - 1][j] + 1, D[i][j - 1] + 1);
  const pair = new Array<number>(I).fill(-1);
  for (let i = I, j = J; i && j; ) {
    if (Math.abs(D[i][j] - D[i - 1][j - 1] - cost(i - 1, j - 1)) < 1e-9) { pair[--i] = --j; } else if (Math.abs(D[i][j] - D[i - 1][j] - 1) < 1e-9) i--; else j--;
  }
  // Bản nháp hầu như không nghe ra chữ nào giống: thường là nhạc hay tiếng động bị đoán thành lời
  const same = pair.filter((j, i) => j >= 0 && A[i] === B[j]).length;
  if (I >= 6 && same < I * 0.12) return draft;
  const out: Word[] = [];
  const lone = (from: number, to: number) => {
    // Bản nháp có mà bản kỹ không có: chỉ lấy khi là cả cụm nghe chắc, nằm ở khoảng bản kỹ để trống
    const run = draft.slice(from, to);
    if (run.length < 2) return [];
    const p = run.reduce((a, w) => a + w.p, 0) / run.length, ms = run[run.length - 1].e - run[0].s;
    return p > 0.6 && ms > 500 ? run : [];
  };
  let i = 0, last = -1;
  while (i <= I) {
    let k = i;
    while (k < I && pair[k] < 0) k++;
    const next = k < I ? pair[k] : J, gap = draft.slice(last + 1, next);
    const s = last >= 0 ? draft[last].e : heard.s, e = k < I ? draft[next].s : heard.e;
    if (k > i) {
      // Bản kỹ có thêm chữ: rải vào khoảng trống giữa hai từ đã biết giờ
      const w = t.slice(i, k), n = w.reduce((a, x) => a + x.length + 1, 0);
      let a = gap.length ? Math.min(gap[0].s, Math.max(s, gap[0].s)) : s, b = gap.length ? gap[gap.length - 1].e : e;
      const need = n * 60 * (w.length >= 4 ? 1.8 : 1);
      if (b - a > need * 1.6) { if (last >= 0 || gap.length) b = a + need * 1.6; else a = b - need * 1.6; }
      if (b - a < w.length * 60) b = a + w.length * 60;
      let at = a;
      for (const x of w) { const d = ((x.length + 1) / n) * (b - a); out.push({ t: x, s: at, e: at + d, p: 0.3 }); at += d; }
    } else out.push(...lone(last + 1, next));
    if (k >= I) break;
    const d = draft[next], far = diff(A[k], B[next]);
    out.push({ t: t[k], s: d.s, e: d.e, p: far === 0 ? 1 : 0.35 });
    last = next; i = k + 1;
  }
  // Giờ phải tăng dần
  for (let q = 1; q < out.length; q++) { if (out[q].s < out[q - 1].s) out[q].s = out[q - 1].s; if (out[q].e < out[q].s + 20) out[q].e = out[q].s + 20; if (out[q - 1].e > out[q].s) out[q - 1].e = Math.max(out[q - 1].s + 1, out[q].s); }
  return out;
}

/** Câu trả lời bị cụt (hết hạn mức chữ) hoặc kẹt vòng lặp thì phải nghe lại đoạn ngắn hơn. */
export function looksBroken(text: string): boolean {
  const t = text.trim();
  return !!t && (!/[.?!…"”'’)]$/.test(t) || looksLooped(t));
}
export function looksLooped(t: string): boolean {
  const w = t.trim().split(/\s+/).map(key);
  for (let n = 2; n <= 8; n++)
    for (let i = 0; i + n * 4 <= w.length; i++) {
      let r = 1;
      while (w.slice(i + r * n, i + (r + 1) * n).join(' ') === w.slice(i, i + n).join(' ')) if (++r >= 4) break;
      if (r >= 4 && new Set(w.slice(i, i + n)).size > 1) return true;
    }
  return false;
}

/** Ghép cả một đoạn; bản nghe kỹ có thể đã bị chia thành nhiều mẩu. */
export const mergeSpan = (draft: Word[], heard: Heard[]): Word[] =>
  heard.flatMap((h, k) => mergeHeard(draft.filter((w) => { const m = (w.s + w.e) / 2; return (!k || m >= h.s) && (k === heard.length - 1 || m < h.e); }), h));
