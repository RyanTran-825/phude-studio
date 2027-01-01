import { getLang, tx } from '../core/i18n';
import { create } from 'zustand';
import { absorb, castText, Char, charOf, findSeries, markSpeakers, newSeries, Scan, mergeSeries, mergeTaste, packSeries, sayOf, Series, signOf, tasteOf, titleOf, unheard, unitsOf, unpackSeries, voiceRanges, windowsOf } from '../core/cast';
import { Cue, DstCue } from '../core/types';
import type { planTranslation } from '../core/units';
import { call } from './native';
import { edit, get, guard, set as setApp, toast, useApp } from './store';

interface State { all: Series[]; open: boolean; pick: string | null }
export const useCast = create<State>(() => ({ all: [], open: false, pick: null }));
export const loadSeries = () => guard(async () => useCast.setState({ all: await call<Series[]>('seriesAll') }));
export const seriesById = (id?: string | null) => useCast.getState().all.find((s) => s.id === id);
export const current = () => seriesById(get().series);
export const useSeries = () => { const id = useApp((s) => s.series); return useCast((s) => s.all.find((x) => x.id === id)); };

const timers = new Map<string, number>();
/** Cập nhật ngay trên màn hình, ghi ra đĩa sau khi ngừng gõ một chút. */
export function putSeries(s: Series) {
  useCast.setState((st) => ({ all: st.all.some((x) => x.id === s.id) ? st.all.map((x) => (x.id === s.id ? s : x)) : [...st.all, s] }));
  clearTimeout(timers.get(s.id));
  timers.set(s.id, window.setTimeout(() => { timers.delete(s.id); const now = seriesById(s.id); if (now) guard(() => call('seriesSave', now)); }, 400));
}
/** Ghi ngay những bảng còn chờ, trước khi app đóng để cập nhật. */
export async function flushSeries() { for (const [id, t] of [...timers]) { clearTimeout(t); timers.delete(id); const s = seriesById(id); if (s) await call('seriesSave', s); } }
export const exportSeries = (s: Series) => guard(async () => {
  const f = await call<string | null>('pickSave', 'series', s.name.replace(/[\\/:*?"<>|]/g, ' ').trim() + '.bangnv');
  if (f) { await call('writeText', f, packSeries(s)); toast(tx('Đã xuất bảng nhân vật.'), 'info', { label: tx('Mở thư mục'), run: () => call('reveal', f) }); }
});
export const importSeries = () => guard(async () => {
  const f = await call<string | null>('pick', 'series');
  if (!f) return;
  const got = unpackSeries(await call<string>('readText', f)), old = useCast.getState().all.find((s) => s.keys.some((k) => got.keys.includes(k)));
  const add = (s: Series) => { putSeries(s); useThis(s.id); useCast.setState({ pick: null }); toast(tx`Đã nhập bảng "${s.name}", ${got.chars.length} nhân vật.`); };
  if (!old) return add(got);
  setApp({ ask: { title: tx`Đã có bảng "${old.name}"`, body: tx('Gộp thì giữ mọi thứ bạn đã đặt, chỉ lấy thêm nhân vật và cặp còn thiếu.'), options: [
    { label: tx('Để thành bảng riêng'), run: () => add({ ...got, name: tx`${got.name} (nhập)`, keys: [] }) }, { label: tx('Gộp vào bảng của tôi'), primary: true, run: () => add(mergeSeries(seriesById(old.id) ?? old, got)) }] } });
});
addEventListener('beforeunload', () => { for (const id of timers.keys()) { const s = seriesById(id); if (s) call('seriesSave', s); } });
export async function removeSeries(id: string) {
  clearTimeout(timers.get(id)); timers.delete(id);
  useCast.setState((st) => ({ all: st.all.filter((s) => s.id !== id) }));
  if (get().series === id) setApp({ series: null, dirty: true });
  await call('seriesRemove', id);
}
export function startSeries(path: string | null): Series { const s = newSeries(path ? titleOf(path) || tx('Phim mới') : tx('Phim mới')); putSeries(s); return s; }
export const useThis = (id: string | null) => setApp({ series: id, dirty: true });
// Mở tập khác của phim đã có bảng: tự nối vào bảng đó
useApp.subscribe((s, p) => {
  if (s.videoPath && s.videoPath !== p.videoPath && !s.series) { const f = findSeries(useCast.getState().all, s.videoPath); if (f) setApp({ series: f.id }); }
});

/** Thu ảnh về cỡ nhỏ để bảng nhẹ. box: [x, y, w, h] theo tỉ lệ 0-1 của ảnh. */
export async function shrink(url: string, box?: [number, number, number, number], max = 320): Promise<string> {
  const img = new Image();
  img.src = url;
  await img.decode().catch(() => { throw new Error(tx('Không đọc được ảnh này.')); });
  const [x, y, w, h] = box ?? [0, 0, 1, 1], W = img.naturalWidth, H = img.naturalHeight, k = Math.min(1, max / Math.max(w * W, h * H));
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w * W * k)); c.height = Math.max(1, Math.round(h * H * k));
  const g = c.getContext('2d')!;
  g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
  g.drawImage(img, x * W, y * H, w * W, h * H, 0, 0, c.width, c.height);
  return c.toDataURL('image/jpeg', 0.86);
}

export interface Listen { src: Cue[]; seriesId: string; video: string | null; duration: number; toName: string; vi: boolean; note: string; model: string; onBusy?: string; resume?: boolean; as: 'cast' | 'translate'; onWindow?: (src: Cue[], k: number, n: number) => void }
/** Nhận diện ai nói với ai cho mọi câu chưa biết; bổ sung nhân vật và cặp xưng hô mới vào bảng. */
export async function identify(o: Listen): Promise<{ src: Cue[]; added: number; brief: string }> {
  let src = o.src, added = 0;
  const briefs: string[] = [];
  const todo = new Set(unheard(src).map((c) => c.id)), units = unitsOf(src), wins = windowsOf(units.filter((u) => u.ids.some((id) => todo.has(id))));
  for (const [k, w] of wins.entries()) {
    const s = seriesById(o.seriesId);
    if (!s) throw new Error(tx('Bảng nhân vật đã bị xóa.'));
    const byId = new Map(src.map((c) => [c.id, c])), at = units.indexOf(w[0]);
    const before = units.slice(Math.max(0, at - 6), at).map((u) => { const y = sayOf(s, byId.get(u.ids[0])); return `${y ? `[${y.who}] ` : ''}${u.text}`; });
    const scan = await call<Scan>('scanCast', o.as, {
      video: o.video, from: w[0].start, to: Math.min(w[w.length - 1].end, o.duration || Infinity), lines: w.map((u, i) => ({ i, start: u.start, end: u.end, text: u.text })),
      chars: s.chars.filter((c) => c.img || c.voice).slice(0, 30).map((c) => ({ name: c.name, img: c.img, voice: c.voice })),
      known: src.filter((c) => c.whoSet && c.start >= w[0].start && c.end <= w[w.length - 1].end && charOf(s, c.who)).slice(0, 40).map((c) => ({ start: c.start, end: c.end, text: c.text, who: sayOf(s, c)!.who })), table: castText(s), before, en: getLang() === 'en', toName: o.toName, vi: o.vi, note: o.note, model: o.model, onBusy: o.onBusy, resume: o.resume,
    });
    // Người dùng có thể vừa sửa bảng trong lúc chờ: ghép vào bản mới nhất
    const r = absorb(seriesById(o.seriesId) ?? s, scan);
    putSeries(r.series); added += r.added.length;
    src = markSpeakers(src, r.series, w, scan);
    o.onWindow?.(src, k + 1, wins.length);
    if (scan.brief) briefs.push(scan.brief.trim());
    if (o.video) { await portraits(o.seriesId, r.added, scan, o.video); await autoVoices(o.seriesId, w, src, scan, o.video); }
  }
  return { src, added, brief: briefs.join(' ') };
}
/** Nhân vật chưa có mẫu giọng: cắt từ những câu AI chắc chắn, hoặc câu người dùng đã xác nhận. */
async function autoVoices(seriesId: string, w: ReturnType<typeof unitsOf>, src: Cue[], scan: Scan, video: string) {
  const byId = new Map(src.map((c) => [c.id, c])), sure = new Set((scan.lines ?? []).filter((l) => l.sure).map((l) => w[l.i]?.ids[0]));
  for (const c of seriesById(seriesId)?.chars ?? []) {
    if (c.voice) continue;
    const s = seriesById(seriesId)!, r = voiceRanges(w, (u) => { const q = byId.get(u.ids[0]); return charOf(s, q?.who)?.id === c.id && (!!q!.whoSet || sure.has(q!.id)); });
    if (!r.length) continue;
    try { const voice = await call<string>('voice', video, r); patchChar(seriesId, c.id, (now) => (now.voice ? {} : { voice, voiceAuto: true })); } catch { /* không có mẫu giọng vẫn làm được */ }
  }
}
/** Lấy mẫu giọng từ tập đang mở. Có câu người dùng đã xác nhận thì chỉ dùng những câu đó. */
export async function voiceFromEpisode(s: Series, id: string) {
  const { src, video } = get();
  if (!video?.acodec) throw new Error(tx('Mở video có tiếng trước.'));
  const byId = new Map(src.map((c) => [c.id, c])), units = unitsOf(src), of = (set: boolean) => voiceRanges(units, (u) => { const q = byId.get(u.ids[0])!; return charOf(s, q.who)?.id === id && (!set || !!q.whoSet); });
  const sure = of(true), r = sure.length ? sure : of(false);
  if (!r.length) throw new Error(tx('Chưa đủ câu rõ của nhân vật này trong tập đang mở (cần khoảng 2 giây, không chồng lời người khác). Chọn đúng người nói cho vài câu rồi thử lại.'));
  patchChar(s.id, id, { voice: await call<string>('voice', video.path, r), voiceAuto: sure.length ? undefined : true });
}
/** Lấy đúng câu đang chọn làm mẫu giọng. */
export async function voiceFromCue(s: Series, cue: Cue) {
  const { video } = get(), c = charOf(s, cue.who);
  if (!video?.acodec || !c) throw new Error(tx('Cần mở video có tiếng và chọn người nói trước.'));
  patchChar(s.id, c.id, { voice: await call<string>('voice', video.path, [[cue.start, Math.min(cue.end, cue.start + 11000)]]), voiceAuto: undefined });
}
let player: HTMLAudioElement | null = null;
export function playVoice(url: string) { player?.pause(); player = new Audio(url); player.play().catch(() => {}); }
/** Nhớ những câu người dùng tự sửa làm mẫu văn phong cho cả phim. */
export function learn() {
  const s = current(), more = tasteOf(get().src, get().dst);
  if (s && more.length) { const taste = mergeTaste(s.taste, more); if (JSON.stringify(taste) !== JSON.stringify(s.taste ?? [])) putSeries({ ...s, taste }); }
}
useApp.subscribe((s, p) => { if (p.dirty && !s.dirty && s.file && s.src === p.src) learn(); });
async function portraits(seriesId: string, ids: string[], scan: Scan, video: string) {
  for (const id of ids) {
    const c = seriesById(seriesId)?.chars.find((x) => x.id === id), f = scan.characters?.find((x) => x.name.trim() === c?.name), b = f?.box;
    if (!c || !f?.at || b?.length !== 4) continue;
    const [y0, x0, y1, x1] = b.map((v) => Math.min(1, Math.max(0, v / 1000)));
    if (x1 - x0 < 0.03 || y1 - y0 < 0.03) continue;
    const px = (x1 - x0) * 0.12, py = (y1 - y0) * 0.12, x = Math.max(0, x0 - px), y = Math.max(0, y0 - py);
    try {
      const img = await shrink(await call<string>('frame', video, +f.at), [x, y, Math.min(1, x1 + px) - x, Math.min(1, y1 + py) - y]);
      patchChar(seriesId, id, (now) => (now.img ? {} : { img }));
    } catch { /* không có ảnh thì người dùng tự thêm */ }
  }
}
export function patchChar(seriesId: string, id: string, p: Partial<Char> | ((c: Char) => Partial<Char>)) {
  const s = seriesById(seriesId);
  if (s) putSeries({ ...s, chars: s.chars.map((c) => (c.id === id ? { ...c, ...(typeof p === 'function' ? p(c) : p) } : c)) });
}

type Plan = ReturnType<typeof planTranslation>;
/** Phần bảng nhân vật gửi kèm yêu cầu dịch. src: câu gốc mới nhất, đã có người nói. */
export function castArgs(s: Series | undefined, plan: Plan, src: Cue[]) {
  const byId = new Map(src.map((c) => [c.id, c]));
  return { secs: plan.secs, gaps: plan.gaps, ...(s ? { cast: castText(s), terms: s.terms, taste: s.taste, say: plan.cueOf.map((c) => { const q = c && byId.get(c.id), y = sayOf(s, q); return y ? { ...y, ...(q!.joke ? { joke: q!.joke } : {}) } : null; }) } : {}) };
}
export const stamp = (s: Series | undefined, src: Cue[], covered: Set<string>) => (s ? src.map((c) => (covered.has(c.id) ? { ...c, said: signOf(s, c) } : c)) : src);

/** Đổi người nói của một câu: áp cho cả câu trọn vẹn, kể cả khi nó trải nhiều dòng phụ đề. */
export function setSpeaker(id: string, p: { who?: string; to?: string }) {
  const src = get().src, u = unitsOf(src).find((x) => x.ids.includes(id)), ids = new Set(u?.ids ?? [id]);
  edit({ src: src.map((c) => (ids.has(c.id) ? { ...c, ...p, whoSet: true } : c)) });
}
export const speakerName = (s: Series | undefined, c: Cue | DstCue) => (s ? charOf(s, c.who)?.name : undefined);
