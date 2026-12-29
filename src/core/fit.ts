import { Cue, DstCue, FitOptions, newId } from './types';

const words = (s: string) => new Set(s.split(' '));
const CLOSE = `["'”’)\\]»]*$`;
export const STRONG = new RegExp(`[.!?…。！？♪]${CLOSE}`);
const WEAK = new RegExp(`[,;:，、；：–—-]${CLOSE}`);
/** Ngắt TRƯỚC các từ này nghe tự nhiên. */
const CONJ = words('và nhưng mà thì để vì nên khi nếu rằng hoặc hay còn với trong trước sau bởi do tuy dù cho như nhằm từ đến tới lúc cùng ' +
  'and but or so because when if that which who while where to for with in on at from than then until after before');
/** Không để các từ này đứng cuối phần trước: chúng dính với từ phía sau ("đến | nửa đêm"). */
const NO_END = words('và nhưng mà thì để vì nên khi nếu rằng hoặc hay còn với trong trước sau bởi do tuy dù cho như nhằm từ đến tới lúc cùng của ở tại về trên dưới giữa ngoài ' +
  'là có không chưa chẳng đừng hãy đã sẽ đang vẫn cũng đều chỉ rất quá hơi càng bị được phải cần muốn nửa mỗi mọi các những một hai ba vài nhiều cái con chiếc người ngôi bức cuốn chuyến việc sự cuộc cả ' +
  "a an the to of and but or so because when if that which who while where for with in on at from than then until after before by as my your his her its our their this these those is are was were be been not don't didn't can't won't will would can could should must have has had i'm you're we're they're he's she's it's i you he she we they very too mr. mrs. ms. dr. st.");
/** Không để các từ này mở đầu phần sau: chúng bổ nghĩa cho từ phía trước. */
const NO_START = words('theo này đó kia ấy đấy nọ nữa rồi lắm nhé nhỉ à ạ hả đâu vậy thôi luôn nhau mình ra vào lên xuống lại đi của');

const bare = (t: string) => t.toLowerCase().replace(/^["'“‘(\[]+/, '');
/** Độ "gãy" nếu ngắt giữa hai từ: 0 là hết câu, càng lớn càng khó nghe. */
export function badness(prev: string, next: string): number {
  if (STRONG.test(prev) && !/^(mr|mrs|ms|dr|st)\.$/i.test(prev)) return 0;
  if (WEAK.test(prev)) return 0.3;
  if (NO_END.has(bare(prev))) return 6;
  if (NO_START.has(bare(next).replace(/[.,!?…]+$/, ''))) return 4;
  if (/^\p{Lu}/u.test(prev) && /^\p{Lu}/u.test(next)) return 4; // tên riêng: "Hà | Nội"
  if (/^\d+$/.test(prev)) return 4;
  return CONJ.has(bare(next)) ? 0.9 : 2.2;
}
const tokenize = (text: string) => {
  const clean = text.replace(/\s+/g, ' ').trim();
  // Chữ Hán, Nhật không có dấu cách: mỗi ký tự là một đơn vị, dấu câu dính vào ký tự trước
  const spaced = clean.includes(' ') || !/[\u3040-\u30ff\u3400-\u9fff]/.test(clean);
  return { clean, glue: spaced ? ' ' : '', tokens: spaced ? clean.split(' ') : clean.match(/.[，。！？、；：…”’）]*/gu) ?? [] };
};

/** Đo độ dài đọc; chữ Hán/Nhật/Hàn tính gấp đôi vì mỗi ký tự nặng hơn. */
export const weight = (s: string) => {
  let n = 0;
  for (const ch of s.replace(/\s+/g, ' ')) n += /[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/.test(ch) ? 2 : 1;
  return n;
};

/** Chia câu thành n phần tại chỗ ngắt tự nhiên và cân nhau nhất. */
export function splitText(text: string, parts: number): string[] {
  const { clean, glue, tokens } = tokenize(text);
  const T = tokens.length, n = Math.min(parts, T);
  if (n <= 1) return [clean];
  const cum = [0];
  tokens.forEach((t, i) => cum.push(cum[i] + weight(t) + glue.length));
  const target = cum[T] / n;
  const best = Array.from({ length: n + 1 }, () => new Array<number>(T + 1).fill(Infinity));
  const from = Array.from({ length: n + 1 }, () => new Array<number>(T + 1).fill(0));
  best[0][0] = 0;
  for (let k = 1; k <= n; k++)
    for (let i = k; i <= T; i++)
      for (let j = k - 1; j < i; j++) {
        if (best[k - 1][j] === Infinity) continue;
        const dev = (cum[i] - cum[j] - target) / target;
        const cost = best[k - 1][j] + dev * dev * 4 + (j > 0 ? badness(tokens[j - 1], tokens[j]) * 0.5 : 0);
        if (cost < best[k][i]) { best[k][i] = cost; from[k][i] = j; }
      }
  const out: string[] = [];
  for (let k = n, i = T; k > 0; k--) { const j = from[k][i]; out.unshift(tokens.slice(j, i).join(glue)); i = j; }
  return out;
}

/** Thoại nhiều người ("- A\\n- B"): mỗi người một dòng, không trộn vào nhau. */
export const isDialogue = (text: string) => { const l = text.split('\n'); return l.length > 1 && l.filter((x) => /^\s*[-–—]/.test(x)).length > 1; };

/** Xuống dòng cho một câu đang hiện: tối đa maxLines dòng, ngắt ở chỗ tự nhiên, các dòng gần bằng nhau. */
export function breakLines(text: string, o: Pick<FitOptions, 'maxLine' | 'maxLines'>): string[] {
  const own = text.split('\n').map((l) => l.trim()).filter(Boolean);
  if (own.length > 1 && own.length <= o.maxLines && (isDialogue(text) || own.every((l) => weight(l) <= o.maxLine))) return own;
  const { clean, glue, tokens } = tokenize(text);
  if (o.maxLines < 2 || weight(clean) <= o.maxLine || tokens.length < 2) return [clean];
  let best = Infinity, at = 1;
  for (let i = 1; i < tokens.length; i++) {
    const a = weight(tokens.slice(0, i).join(glue)), b = weight(tokens.slice(i).join(glue));
    const over = Math.max(0, a - o.maxLine) + Math.max(0, b - o.maxLine);
    const cost = over * 3 + Math.abs(a - b) / o.maxLine * 2.5 + badness(tokens[i - 1], tokens[i]) * 0.45;
    if (cost < best) { best = cost; at = i; }
  }
  return [tokens.slice(0, at).join(glue), tokens.slice(at).join(glue)];
}

/** Gom các dòng phụ đề gốc bị cắt giữa chừng thành câu trọn vẹn. Trả về các nhóm câu liền nhau. */
export function sentences(src: Cue[]): Cue[][] {
  const flat = (c: Cue) => c.text.replace(/\s+/g, ' ').trim();
  const alone = (c: Cue) => isDialogue(c.text) || /^[\[(♪#]/.test(flat(c)) || /[\])♪#]$/.test(flat(c));
  const punct = src.filter((c) => STRONG.test(flat(c))).length / Math.max(1, src.length);
  // Phụ đề tự động không có dấu câu: chỉ dám ghép vài dòng dính liền nhau
  const bareSub = punct < 0.15;
  const goesOn = (a: Cue, b: Cue) => {
    const t = flat(a), n = flat(b), gap = b.start - a.end;
    if (a.part !== b.part || alone(a) || alone(b) || gap > (bareSub ? 250 : 1000)) return false;
    if (/^[-–—]/.test(n)) return false;
    if (/\b(mr|mrs|ms|dr|st)\.$/i.test(t)) return true;
    if (/(…|\.\.\.)["'”’]*$/.test(t)) return /^(…|\.\.\.)?\p{Ll}/u.test(n);
    return !STRONG.test(t);
  };
  const out: Cue[][] = [];
  let cur: Cue[] = [];
  const size = (l: Cue[]) => l.reduce((n, c) => n + weight(flat(c)), 0);
  for (const c of src) {
    if (cur.length && goesOn(cur[cur.length - 1], c)) {
      if (cur.length >= (bareSub ? 3 : 6) || c.end - cur[0].start > 16000 || size(cur) + weight(flat(c)) > 320) {
        // Dài quá thì cắt ở dấu phẩy gần nhất thay vì cắt bừa
        let k = cur.length;
        while (k > 1 && !WEAK.test(flat(cur[k - 1]))) k--;
        if (!WEAK.test(flat(cur[k - 1]))) k = cur.length;
        out.push(cur.slice(0, k));
        cur = cur.slice(k);
      }
      cur.push(c);
    } else { if (cur.length) out.push(cur); cur = [c]; }
  }
  if (cur.length) out.push(cur);
  return out;
}

/** Vị trí theo thời gian có lời (bỏ khoảng nghỉ giữa các câu gốc) đổi sang giờ thật. */
function clockOf(from: Cue[]) {
  const cum = [0];
  from.forEach((c, i) => cum.push(cum[i] + Math.max(1, c.end - c.start)));
  const total = cum[from.length];
  const at = (p: number) => { let i = 0; while (i < from.length - 1 && p > cum[i + 1]) i++; return Math.round(from[i].start + p - cum[i]); };
  return { cum, total, at };
}

/** Xếp giờ cho các phần của một câu; ranh giới gần chỗ câu gốc đổi dòng thì hít vào đó. */
export function timeParts(texts: string[], from: Cue[], end: number): [number, number][] {
  const { cum, total, at } = clockOf(from);
  const ws = texts.map((t) => Math.max(4, weight(t))), sum = ws.reduce((a, b) => a + b, 0);
  const out: [number, number][] = [];
  let acc = 0, start = from[0].start, last = 0;
  texts.forEach((_, i) => {
    if (i === texts.length - 1) { out.push([start, Math.max(start + 1, end)]); return; }
    acc += ws[i];
    let p = total * acc / sum;
    let e = at(p), next = e;
    const tol = Math.min(900, 0.35 * total * Math.min(ws[i], ws[i + 1]) / sum);
    let k = -1;
    for (let j = 1; j < from.length; j++) if (cum[j] > last && Math.abs(cum[j] - p) <= tol && (k < 0 || Math.abs(cum[j] - p) < Math.abs(cum[k] - p))) k = j;
    if (k > 0) { e = from[k - 1].end; next = from[k].start; p = cum[k]; }
    e = Math.max(start + 1, e);
    out.push([start, e]); start = Math.max(e, next); last = p;
  });
  return out;
}

/** Chia bản dịch của một câu trọn vẹn thành các lần hiện: vừa số dòng, ngắt tự nhiên, bám nhịp câu gốc. */
export function segment(text: string, from: Cue[], o: FitOptions): string[] {
  if (isDialogue(text)) return [text];
  const { clean, glue, tokens } = tokenize(text);
  const T = tokens.length, { cum, total } = clockOf(from);
  if (T < 2) return [clean];
  const cw = [0];
  tokens.forEach((t, i) => cw.push(cw[i] + weight(t) + glue.length));
  const all = cw[T];
  const cap = o.maxLine * o.maxLines;
  const cost = new Array<number>(T + 1).fill(Infinity), prev = new Array<number>(T + 1).fill(0);
  cost[0] = 0;
  for (let i = 1; i <= T; i++)
    for (let j = i - 1; j >= 0; j--) {
      const w = cw[i] - cw[j] - glue.length;
      if (w > cap && j < i - 1) break;
      const piece = tokens.slice(j, i).join(glue);
      const long = Math.max(0, Math.max(...breakLines(piece, o).map(weight)) - o.maxLine);
      const ms = total * (cw[i] - cw[j]) / all;
      let c = cost[j] + 0.7 + (long ? 2 + long * 1.5 : 0);
      if (w < 14 && (j > 0 || i < T)) c += (14 - w) * 0.15;
      if (ms < 1000 && (j > 0 || i < T)) c += (1000 - ms) / 500;
      if (ms > 6000) c += (ms - 6000) / 1500;
      if (i < T) {
        const bad = badness(tokens[i - 1], tokens[i]), p = total * cw[i] / all;
        const near = Math.min(...cum.slice(1, -1).map((x) => Math.abs(x - p)), Infinity);
        c += bad * 1.3 + (near < 900 ? -0.9 * (1 - near / 900) : 0);
      }
      if (c < cost[i]) { cost[i] = c; prev[i] = j; }
    }
  const out: string[] = [];
  for (let i = T; i > 0; i = prev[i]) out.unshift(tokens.slice(prev[i], i).join(glue));
  return out;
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
 * Đưa câu dịch về khung giờ câu gốc.
 * resplit: ghép các mảnh cùng một câu rồi ngắt lại cho tự nhiên. Câu đã khóa giờ hoặc tự ngắt tay được giữ nguyên.
 * Phải đọc quá nhanh thì mượn thêm khoảng trống phía sau.
 */
export function fitToSource(src: Cue[], dst: DstCue[], o: FitOptions, resplit = true): DstCue[] {
  const byId = new Map(src.map((c) => [c.id, c]));
  const starts = src.map((c) => c.start).sort((a, b) => a - b);
  const out: DstCue[] = [];
  const place = (g: DstCue[], ids: string[], split: boolean) => {
    const from = ids.map((id) => byId.get(id)).filter((c): c is Cue => !!c).sort((a, b) => a.start - b.start);
    if (!from.length || g.some((c) => c.locked)) { out.push(...g); return; }
    const texts = split && !g.some((c) => c.manual) ? segment(g.length > 1 ? g.map((c) => c.text).join(' ') : g[0].text, from, o) : g.map((c) => c.text);
    const start = from[0].start, srcEnd = Math.max(...from.map((c) => c.end));
    let end = srcEnd;
    const need = texts.reduce((a, t) => a + weight(t), 0) / o.maxCps * 1000;
    if (need > end - start) {
      const next = starts.find((s) => s >= srcEnd) ?? Infinity;
      end = Math.max(end, Math.min(start + need, srcEnd + o.maxExtend, next - o.minGap));
    }
    timeParts(texts, from, end).forEach(([s, e], i) => {
      const base = g[i] ?? { ...g[0], id: newId() };
      out.push({ ...base, start: s, end: e, text: texts[i], srcIds: ids });
    });
  };
  if (!resplit) for (const g of groups(dst)) place(g, g[0].srcIds, false);
  else {
    const unitOf = new Map<string, number>();
    sentences(src).forEach((u, i) => u.forEach((c) => unitOf.set(c.id, i)));
    const units = new Map<string, DstCue[][]>();
    for (const g of groups(dst)) {
      const n = new Set(g[0].srcIds.map((id) => unitOf.get(id)));
      const key = n.size === 1 && !n.has(undefined) ? `u${[...n][0]}` : groupKey(g[0]);
      units.set(key, [...(units.get(key) ?? []), g]);
    }
    for (const gs of units.values()) {
      if (gs.length > 1 && !gs.flat().some((c) => c.locked || c.manual || isDialogue(c.text)))
        place(gs.flat().sort((a, b) => a.start - b.start), [...new Set(gs.flatMap((g) => g[0].srcIds))], true);
      else for (const g of gs) place(g, g[0].srcIds, true);
    }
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
    { ...c, start: t[0][0], end: t[0][1], text: parts[0], manual: true },
    { ...c, id: newId(), start: t[1][0], end: t[1][1], text: parts[1], manual: true },
    ...dst.slice(i + 1),
  ];
}

export function mergeNext<T extends Cue>(cues: T[], id: string): T[] {
  const i = cues.findIndex((c) => c.id === id);
  if (i < 0 || i + 1 >= cues.length) return cues;
  const a = cues[i], b = cues[i + 1];
  const merged = { ...a, end: Math.max(a.end, b.end), text: `${a.text} ${b.text}`.trim() };
  const ids = (x: T) => (x as unknown as DstCue).srcIds;
  if (ids(a)) Object.assign(merged, { manual: true, srcIds: [...new Set([...ids(a), ...ids(b)])] });
  return [...cues.slice(0, i), merged, ...cues.slice(i + 2)];
}
