import { Cue, DstCue, newId } from './types';
import { isDialogue, sentences } from './fit';

/** auto: do AI thêm, người dùng chưa xem lại. */
export interface Char { id: string; name: string; vi?: string; alias?: string; gender?: 'nam' | 'nữ' | ''; about?: string; img?: string; auto?: boolean }
/** Một chiều: from nói với to thì tự xưng self, gọi người kia là call. */
export interface Rel { from: string; to: string; self: string; call: string; note?: string; auto?: boolean }
/** Bảng nhân vật dùng chung cho mọi tập của một phim. moved: nhân vật đã gộp, mã cũ trỏ sang mã mới. */
export interface Series { id: string; name: string; keys: string[]; chars: Char[]; rels: Rel[]; moved: Record<string, string> }

export const UNKNOWN = '?', GROUP = 'all';
export const norm = (s: string) => s.toLowerCase().normalize('NFC').replace(/\b(19|20)\d\d\b/g, ' ').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

/** Tên phim đoán từ đường dẫn: phần trước "S01E02" trong tên file, không có thì tên thư mục phim (bỏ qua thư mục Season 1, Mùa 1). */
export function titleOf(path: string): string {
  const seg = path.split(/[\\/]/), file = (seg.pop() ?? '').replace(/\.\w+$/, '');
  const tidy = (s: string) => s.replace(/[._]+/g, ' ').replace(/[([]\s*(19|20)\d\d\s*[)\]]/g, ' ').replace(/[\s\-–]+$/, '').replace(/\s+/g, ' ').trim();
  const m = /^(.*?)[\s._\-–([]*(?:s\d{1,2}[\s._]*e\d{1,3}|\b\d{1,2}x\d{2}\b|\btập\s*\d+|\bep(?:isode)?[\s._]*\d+)/i.exec(file);
  if (m && tidy(m[1])) return tidy(m[1]);
  while (seg.length && /^(season|mùa|phần|series|s)\s*\d+$/i.test(seg[seg.length - 1].trim())) seg.pop();
  const dir = tidy(seg.pop() ?? '');
  return m && dir && !/^[a-z]:$/i.test(dir) ? dir : tidy(file);
}
export const newSeries = (name: string): Series => ({ id: newId(), name, keys: [norm(name)].filter(Boolean), chars: [], rels: [], moved: {} });
export const findSeries = (all: Series[], path: string) => { const k = norm(titleOf(path)); return k ? all.find((s) => s.keys.includes(k)) : undefined; };

const live = (s: Series, id?: string) => { let k = id; for (let i = 0; k && s.moved[k] && i < 20; i++) k = s.moved[k]; return k; };
export const charOf = (s: Series, id?: string) => { const k = live(s, id); return s.chars.find((c) => c.id === k); };
export const byNameIn = (s: Series, name: string): Char | undefined => {
  const k = norm(name);
  return k ? s.chars.find((c) => [c.name, c.vi ?? '', ...(c.alias ?? '').split(/[,;/]/)].some((x) => norm(x) === k)) : undefined;
};
export const relOf = (s: Series, from?: string, to?: string) => { const a = live(s, from), b = live(s, to); return s.rels.find((r) => r.from === a && r.to === b); };
const mirror = (r: Rel | undefined, q: Pick<Rel, 'self' | 'call'>) => !!r && r.self === q.call && r.call === q.self;

/** Sửa một chiều. Chiều ngược lại đi theo, trừ khi người dùng đã đặt nó khác đi. */
export function setRel(s: Series, from: string, to: string, p: Partial<Rel>, auto = false): Series {
  const old = relOf(s, from, to), now: Rel = { from, to, self: '', call: '', ...old, ...p, auto: auto || undefined };
  const back = to === GROUP ? undefined : relOf(s, to, from);
  const follow = to !== GROUP && (p.self != null || p.call != null) && (!back || back.auto || (old ? mirror(back, old) : !back.self && !back.call));
  const rels = s.rels.filter((r) => r !== old && !(follow && r === back));
  rels.push(now);
  if (follow) rels.push({ ...back, from: to, to: from, self: now.call, call: now.self, auto: auto || undefined });
  return { ...s, rels };
}
export const dropPair = (s: Series, a: string, b: string): Series => ({ ...s, rels: s.rels.filter((r) => !((r.from === a && r.to === b) || (r.from === b && r.to === a))) });
export const dropChar = (s: Series, id: string): Series => ({ ...s, chars: s.chars.filter((c) => c.id !== id), rels: s.rels.filter((r) => r.from !== id && r.to !== id) });
/** Gộp nhân vật trùng: giữ mọi thứ của người nhận, chỉ lấy thêm chỗ còn thiếu. */
export function joinChar(s: Series, from: string, into: string): Series {
  const a = s.chars.find((c) => c.id === from), b = s.chars.find((c) => c.id === into);
  if (!a || !b || a === b) return s;
  const names = [...(b.alias ?? '').split(','), a.name, ...(a.alias ?? '').split(',')].map((x) => x.trim()).filter((x) => x && norm(x) !== norm(b.name));
  const c: Char = { ...b, img: b.img || a.img, about: b.about || a.about, gender: b.gender || a.gender, vi: b.vi || a.vi, alias: [...new Set(names)].join(', ') };
  const rels = [...s.rels];
  for (const r of s.rels) if (r.from === from || r.to === from) {
    rels.splice(rels.indexOf(r), 1);
    const n = { ...r, from: r.from === from ? into : r.from, to: r.to === from ? into : r.to };
    if (n.from !== n.to && !rels.some((x) => x.from === n.from && x.to === n.to)) rels.push(n);
  }
  return { ...s, chars: s.chars.filter((x) => x.id !== from).map((x) => (x.id === into ? c : x)), rels, moved: { ...s.moved, [from]: into } };
}

// ---------- Nhận diện ----------
export interface Scan {
  characters?: { name: string; vi?: string; gender?: string; about?: string; at?: string; box?: number[] }[];
  pairs?: { from: string; to: string; self: string; call: string }[];
  lines?: { i: number; from: string; to: string }[];
}
export interface Unit { ids: string[]; start: number; end: number; text: string }
export const unitsOf = (src: Cue[]): Unit[] => sentences(src).map((u) => ({ ids: u.map((c) => c.id), start: u[0].start, end: u[u.length - 1].end, text: u.map((c) => (isDialogue(c.text) ? c.text.replace(/\n/g, ' / ') : c.text.replace(/\s+/g, ' ').trim())).join(' ') }));
/** Chia tập thành khúc vừa một lần gửi: tối đa 12 phút và 220 câu. */
export function windowsOf(units: Unit[]): Unit[][] {
  const out: Unit[][] = [];
  for (const u of units) { const w = out[out.length - 1]; if (w && u.end - w[0].start < 12 * 60e3 && w.length < 220) w.push(u); else out.push([u]); }
  return out;
}
/** Đưa kết quả của AI vào bảng: chỉ thêm và điền chỗ trống, không bao giờ sửa thứ đã có. */
export function absorb(s: Series, scan: Scan): { series: Series; added: string[] } {
  let out: Series = { ...s, chars: [...s.chars], rels: [...s.rels] };
  const added: string[] = [], g = (x?: string): Char['gender'] => (/^(nam|male)$/i.test(x ?? '') ? 'nam' : /^(nữ|nu|female)$/i.test(x ?? '') ? 'nữ' : '');
  for (const c of scan.characters ?? []) {
    const name = c.name?.trim();
    if (!name || name === UNKNOWN || norm(name) === norm('nhóm')) continue;
    const old = byNameIn(out, name);
    if (old) out.chars = out.chars.map((x) => (x === old ? { ...x, gender: x.gender || g(c.gender), about: x.about || c.about?.trim(), vi: x.vi || c.vi?.trim() } : x));
    else { const id = newId(); out.chars.push({ id, name, vi: c.vi?.trim(), gender: g(c.gender), about: c.about?.trim(), auto: true }); added.push(id); }
  }
  for (const p of scan.pairs ?? []) {
    const a = byNameIn(out, p.from ?? ''), b = isGroup(p.to) ? GROUP : byNameIn(out, p.to ?? '')?.id;
    if (!a || !b || a.id === b || !p.self?.trim() || !p.call?.trim() || relOf(out, a.id, b)) continue;
    const back = b === GROUP ? undefined : relOf(out, b, a.id);
    out = back ? { ...out, rels: [...out.rels, { from: a.id, to: b, self: back.auto ? p.self.trim() : back.call, call: back.auto ? p.call.trim() : back.self, auto: true }] }
      : { ...out, rels: [...out.rels, { from: a.id, to: b, self: p.self.trim(), call: p.call.trim(), auto: true }] };
  }
  // Cặp chỉ có một chiều: chiều kia là đảo lại
  for (const r of [...out.rels]) if (r.to !== GROUP && !relOf(out, r.to, r.from)) out.rels = [...out.rels, { from: r.to, to: r.from, self: r.call, call: r.self, auto: true }];
  return { series: out, added };
}
const isGroup = (n?: string) => /^(nhóm|nhiều người|mọi người|khán giả|group|all)$/i.test((n ?? '').trim());
/** Ghi người nói vào từng câu. Câu người dùng đã tự chọn thì giữ nguyên. */
export function markSpeakers(src: Cue[], s: Series, units: Unit[], scan: Scan): Cue[] {
  const who = new Map<string, [string, string]>();
  units.forEach((u) => u.ids.forEach((id) => who.set(id, [UNKNOWN, UNKNOWN])));
  for (const l of scan.lines ?? []) {
    const u = units[l.i];
    if (!u) continue;
    const a = byNameIn(s, l.from ?? '')?.id ?? UNKNOWN, b = isGroup(l.to) ? GROUP : byNameIn(s, l.to ?? '')?.id ?? UNKNOWN;
    u.ids.forEach((id) => who.set(id, [a, b === a ? UNKNOWN : b]));
  }
  return src.map((c) => { const w = who.get(c.id); return !w || c.whoSet ? c : { ...c, who: w[0], to: w[1] }; });
}

// ---------- Dùng khi dịch ----------
const show = (c?: Char) => (c ? c.name + (c.vi && norm(c.vi) !== norm(c.name) ? ` (bản dịch gọi là "${c.vi}")` : '') : '');
export function castText(s: Series): string {
  if (!s.chars.length) return '';
  const nm = (id: string) => (id === GROUP ? 'nhiều người' : charOf(s, id)?.name ?? '');
  return [
    'Nhân vật:', ...s.chars.map((c) => `- ${show(c)}${c.alias ? `, còn gọi là ${c.alias}` : ''}${c.gender ? `, ${c.gender}` : ''}${c.about ? `: ${c.about}` : ''}`),
    'Cách xưng hô, bắt buộc theo:', ...s.rels.filter((r) => (r.self || r.call) && nm(r.from) && nm(r.to)).map((r) => `- ${nm(r.from)} nói với ${nm(r.to)}: tự xưng "${r.self}", gọi người nghe là "${r.call}"${r.note ? ` (${r.note})` : ''}`),
  ].join('\n');
}
/** Dấu vết xưng hô một câu đang dùng, để biết câu nào cũ khi bảng thay đổi. */
export const signOf = (s: Series, c: Pick<Cue, 'who' | 'to'>) => {
  const a = charOf(s, c.who), r = a && relOf(s, c.who, c.to);
  return a ? [a.id, live(s, c.to) ?? '', r?.self ?? '', r?.call ?? '', r?.note ?? ''].join('|') : '';
};
export function sayOf(s: Series, c?: Cue): { who: string; say?: string } | null {
  const a = c && charOf(s, c.who);
  if (!a) return null;
  const b = c!.to === GROUP ? 'nhiều người' : charOf(s, c!.to)?.name, r = relOf(s, c!.who, c!.to);
  return { who: a.name + (b ? ` nói với ${b}` : ''), ...(r && (r.self || r.call) ? { say: `xưng "${r.self}", gọi "${r.call}"${r.note ? `, ${r.note}` : ''}` } : {}) };
}
/** Câu đã dịch theo xưng hô khác bảng hiện tại. Bỏ qua câu người dùng tự sửa chữ. */
export function staleCues(s: Series, src: Cue[], dst: DstCue[]): Cue[] {
  const done = new Map<string, boolean>();
  for (const d of dst) for (const id of d.srcIds) done.set(id, (done.get(id) ?? false) || !!d.mine);
  return src.filter((c) => done.get(c.id) === false && relOf(s, c.who, c.to) && charOf(s, c.who) && c.said !== signOf(s, c));
}
export const unheard = (src: Cue[]) => src.filter((c) => !c.who);
