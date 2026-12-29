import { Cue, DstCue, FitOptions, newId } from './types';

const STRONG = /[.!?…。！？]["'”’)]*$/;
const WEAK = /[,;:，、；：–—-]["'”’)]*$/;
// Ngắt TRƯỚC các từ nối này nghe tự nhiên hơn là ngắt giữa cụm
const CONJ = new Set(
  ('và nhưng mà thì để vì nên khi nếu rằng hoặc hay còn với trong trước sau bởi do tuy dù cho như nhằm từ đến ' +
    'and but or so because when if that which who while where to for with in on at from than then').split(' '),
);

/** Đo độ dài đọc; chữ Hán/Nhật/Hàn tính gấp đôi vì mỗi ký tự nặng hơn. */
export const weight = (s: string) => {
  let n = 0;
  for (const ch of s.replace(/\s+/g, ' ')) n += /[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/.test(ch) ? 2 : 1;
  return n;
};

/** Chia câu thành n phần tại chỗ ngắt tự nhiên và cân nhau nhất. */
export function splitText(text: string, parts: number): string[] {
  const clean = text.replace(/\s+/g, ' ').trim();
  const spaced = clean.includes(' ');
  const tokens = spaced ? clean.split(' ') : [...clean];
  const glue = spaced ? ' ' : '';
  const n = Math.min(parts, tokens.length);
  if (n <= 1) return [clean];

  const total = weight(clean);
  const target = total / n;
  const cum = [0];
  tokens.forEach((t, i) => cum.push(cum[i] + weight(t) + (spaced ? 1 : 0)));
  const breakCost = (i: number) => {
    // ngắt giữa token i-1 và i
    if (STRONG.test(tokens[i - 1])) return -0.5;
    if (WEAK.test(tokens[i - 1])) return -0.2;
    if (CONJ.has(tokens[i].toLowerCase())) return 0;
    return 0.35;
  };
  // Quy hoạch động: best[k][i] = chi phí nhỏ nhất khi i token đầu chia thành k phần
  const T = tokens.length;
  const best = Array.from({ length: n + 1 }, () => new Array<number>(T + 1).fill(Infinity));
  const from = Array.from({ length: n + 1 }, () => new Array<number>(T + 1).fill(0));
  best[0][0] = 0;
  for (let k = 1; k <= n; k++)
    for (let i = k; i <= T; i++)
      for (let j = k - 1; j < i; j++) {
        if (best[k - 1][j] === Infinity) continue;
        const dev = (cum[i] - cum[j] - target) / target;
        const cost = best[k - 1][j] + dev * dev * 2 + (j > 0 ? breakCost(j) : 0);
        if (cost < best[k][i]) { best[k][i] = cost; from[k][i] = j; }
      }
  const out: string[] = [];
  for (let k = n, i = T; k > 0; k--) { const j = from[k][i]; out.unshift(tokens.slice(j, i).join(glue)); i = j; }
  return out;
}

export function autoSplit(text: string, maxChars: number): string[] {
  const w = weight(text);
  if (!maxChars || w <= maxChars) return [text];
  for (let n = Math.ceil(w / maxChars); ; n++) {
    const parts = splitText(text, n);
    if (parts.every((p) => weight(p) <= maxChars) || n >= Math.ceil(w / maxChars) + 2 || parts.length < n) return parts;
  }
}

/** Chia khoảng [start,end] cho các phần theo độ dài chữ. */
export function distribute(start: number, end: number, texts: string[]): [number, number][] {
  const ws = texts.map((t) => Math.max(4, weight(t)));
  const sum = ws.reduce((a, b) => a + b, 0);
  let acc = 0;
  const edges = [start, ...ws.map((w) => Math.round(start + ((end - start) * (acc += w)) / sum))];
  return texts.map((_, i) => [edges[i], Math.max(edges[i] + 1, edges[i + 1])]);
}

export const sourceRange = (srcIds: string[], byId: Map<string, Cue>): [number, number] | null => {
  const s = srcIds.map((id) => byId.get(id)).filter((c): c is Cue => !!c);
  return s.length ? [Math.min(...s.map((c) => c.start)), Math.max(...s.map((c) => c.end))] : null;
};

export const groupKey = (d: DstCue) => (d.srcIds.length ? d.srcIds.join('+') : d.id);

/** Gom các câu dịch liền nhau của cùng một câu gốc. */
export function groups(dst: DstCue[]): DstCue[][] {
  const map = new Map<string, DstCue[]>();
  for (const d of dst) {
    const k = groupKey(d);
    const g = map.get(k);
    if (g) g.push(d); else map.set(k, [d]);
  }
  return [...map.values()];
}

/**
 * Đưa câu dịch về khung giờ câu gốc: ngắt câu quá dài, chia giờ theo độ dài chữ,
 * và mượn khoảng trống phía sau nếu phải đọc quá nhanh. Câu đã khóa giờ được giữ nguyên.
 */
export function fitToSource(src: Cue[], dst: DstCue[], o: FitOptions, resplit = true): DstCue[] {
  const byId = new Map(src.map((c) => [c.id, c]));
  const starts = src.map((c) => c.start).sort((a, b) => a - b);
  const out: DstCue[] = [];
  for (const g of groups(dst)) {
    const range = sourceRange(g[0].srcIds, byId);
    if (!range || g.some((c) => c.locked)) { out.push(...g); continue; }
    // Chỉ tự ngắt câu còn nguyên; nhóm người dùng đã ngắt tay thì giữ cách ngắt
    const texts = resplit && g.length === 1 ? autoSplit(g[0].text, o.maxChars) : g.map((c) => c.text);
    const [start, srcEnd] = range;
    let end = srcEnd;
    const need = texts.reduce((a, t) => a + weight(t), 0) / o.maxCps * 1000;
    if (need > end - start) {
      const next = starts.find((s) => s >= srcEnd) ?? Infinity;
      end = Math.max(end, Math.min(start + need, srcEnd + o.maxExtend, next - o.minGap));
    }
    distribute(start, end, texts).forEach(([s, e], i) => {
      const base = g[i] ?? { ...g[0], id: newId() };
      out.push({ ...base, start: s, end: e, text: texts[i] });
    });
  }
  return out.sort((a, b) => a.start - b.start);
}

/** Ngắt một câu dịch tại vị trí con trỏ (hoặc tự chọn chỗ). Tổng thời gian giữ nguyên. */
export function splitDst(dst: DstCue[], id: string, at?: number): DstCue[] {
  const i = dst.findIndex((c) => c.id === id);
  if (i < 0) return dst;
  const c = dst[i];
  const inside = at != null && c.text.slice(0, at).trim() && c.text.slice(at).trim();
  const parts = inside ? [c.text.slice(0, at).trim(), c.text.slice(at).trim()] : splitText(c.text, 2);
  if (parts.length < 2) return dst;
  const t = distribute(c.start, c.end, parts);
  return [
    ...dst.slice(0, i),
    { ...c, start: t[0][0], end: t[0][1], text: parts[0] },
    { ...c, id: newId(), start: t[1][0], end: t[1][1], text: parts[1] },
    ...dst.slice(i + 1),
  ];
}

export function mergeNext<T extends Cue>(cues: T[], id: string): T[] {
  const i = cues.findIndex((c) => c.id === id);
  if (i < 0 || i + 1 >= cues.length) return cues;
  const a = cues[i], b = cues[i + 1];
  const merged = { ...a, end: Math.max(a.end, b.end), text: `${a.text} ${b.text}`.trim() };
  const ids = (x: T) => (x as unknown as DstCue).srcIds;
  if (ids(a)) (merged as unknown as DstCue).srcIds = [...new Set([...ids(a), ...ids(b)])];
  return [...cues.slice(0, i), merged, ...cues.slice(i + 2)];
}
