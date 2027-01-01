import { Lang, tr, tx } from '../core/i18n';
import { create } from 'zustand';
import { Cue, DstCue, DubClip, DubSettings, emptyProject, Part, defaultStyle, defaultDub, defaultFit, FitOptions, Project, StyleSet, Track, VideoInfo } from '../core/types';
import { groupKey, sourceRange } from '../core/fit';
import { baseName, call, Cancel, on } from './native';
import { parseSubtitles } from '../core/srt';
import { alignTranslation, Incoming } from '../core/align';
import { clipKey, dubUnits } from '../core/dub';
import { byName, energyOf, PartFile, placeParts } from '../core/parts';
import { locate } from '../core/sync';
import { chime } from './chime';

/** Đồng hồ phát nằm ngoài React để không vẽ lại cả giao diện 60 lần mỗi giây. */
export const clock = {
  t: 0, playing: false,
  seek: (_ms: number) => {}, toggle: () => {}, playRange: (_a: number, _b: number) => {}, fullscreen: () => {},
  listeners: new Set<() => void>(),
  set(t: number) { this.t = t; this.listeners.forEach((f) => f()); },
};

export type Tab = 'cue' | 'timing' | 'translate' | 'style' | 'dub';
export interface Toast { id: number; kind: 'info' | 'error'; text: string; action?: { label: string; run: () => void } }
export interface Busy { job: string; label: string; p: number | null; since?: number }
/** Kết quả lần chạy gần nhất, giữ lại trên thẻ tới lần chạy sau. */
export interface Done { ok: boolean; text: string; at: number }

interface State extends Project {
  file: string | null;
  video: VideoInfo | null;
  playSrc: string | null;
  peaks: Uint8Array | null;
  energy: Float32Array | null;
  sel: { track: Track; id: string } | null;
  /** Những dòng đang được đánh dấu để xóa cùng lúc; null là không ở chế độ chọn nhiều */
  picked: Set<string> | null;
  tab: Tab;
  /** Phóng to khung video: tạm ẩn danh sách và bảng chỉnh */
  wide: boolean;
  clips: Record<string, DubClip>;
  busy: Record<string, Busy>;
  done: Record<string, Done>;
  toasts: Toast[];
  ask: { title: string; body?: string; options: { label: string; primary?: boolean; run: () => void }[] } | null;
  exporting: boolean;
  dirty: boolean;
  canUndo: boolean; canRedo: boolean;
}

export const useApp = create<State>(() => ({
  ...emptyProject(), file: null, video: null, playSrc: null, peaks: null, energy: null, sel: null, picked: null, tab: 'cue', wide: false,
  clips: {}, busy: {}, done: {}, toasts: [], ask: null, exporting: false, dirty: false, canUndo: false, canRedo: false,
}));
export const get = useApp.getState;
export const set = useApp.setState;

// ---------- Hoàn tác ----------
type Snap = Pick<State, 'src' | 'dst' | 'style' | 'dub' | 'fit' | 'parts'>;
const snap = (): Snap => { const { src, dst, style, dub, fit, parts } = get(); return { src, dst, style, dub, fit, parts }; };
let past: Snap[] = [], future: Snap[] = [];
let lastKey = '', lastAt = 0;

/** Mọi thay đổi dự án đi qua đây. Cùng key liên tiếp (kéo chuột, gõ chữ) gộp thành một bước hoàn tác. */
export function edit(patch: Partial<Snap>, key = '') {
  const now = Date.now();
  if (!key || key !== lastKey || now - lastAt > 1200) { past.push(snap()); if (past.length > 200) past.shift(); }
  lastKey = key; lastAt = now; future = [];
  const p = { ...patch };
  if (p.src) p.src = [...p.src].sort((a, b) => a.start - b.start);
  if (p.dst) p.dst = [...p.dst].sort((a, b) => a.start - b.start);
  set({ ...p, dirty: true, canUndo: true, canRedo: false });
}
export const endGesture = () => { lastKey = ''; };
function travel(from: Snap[], to: Snap[]) {
  const s = from.pop();
  if (!s) return;
  to.push(snap()); lastKey = '';
  set({ ...s, dirty: true, canUndo: past.length > 0, canRedo: future.length > 0 });
}
export const undo = () => travel(past, future);
export const redo = () => travel(future, past);
const resetHistory = () => { past = []; future = []; lastKey = ''; set({ canUndo: false, canRedo: false }); };

// ---------- Thông báo ----------
let toastId = 0;
export function toast(text: string, kind: Toast['kind'] = 'info', action?: Toast['action']) {
  const id = ++toastId;
  text = tr(text);
  set((s) => ({ toasts: [...s.toasts.slice(-1), { id, kind, text, action }] }));
  setTimeout(() => dismiss(id), kind === 'error' ? 12000 : action ? 9000 : 4500);
}
export const dismiss = (id: number) => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) }));
export const setBusy = (job: string, b: Omit<Busy, 'job'> | null) => set((s) => {
  const busy = { ...s.busy };
  if (b) busy[job] = { job, ...b, since: b.since ?? s.busy[job]?.since ?? Date.now() }; else delete busy[job];
  return { busy };
});
const RINGS = ['asr', 'translate', 'cast', 'tts', 'export', 'batch', 'flow'];
/** Ghi lại kết quả trên thẻ và báo của Windows nếu người dùng đang ở cửa sổ khác. */
export function finish(job: string, ok: boolean, text: string) {
  text = tr(text);
  set((s) => ({ done: { ...s.done, [job]: { ok, text, at: Date.now() } } }));
  if (RINGS.includes(job)) chime(!ok ? 'bad' : job === 'cast' ? 'check' : 'done');
  if (!document.hasFocus()) try { call('flash').catch(() => {}); new Notification('PhuDe Studio', { body: text }); } catch { /* máy chặn thông báo */ }
}
/** Bọc một việc: hiện tiến độ, báo lỗi, im lặng khi người dùng tự hủy. */
export async function task<T>(job: string, label: string, fn: () => Promise<T>): Promise<T | undefined> {
  setBusy(job, null);
  set((s) => { const done = { ...s.done }; delete done[job]; return { done }; });
  setBusy(job, { label, p: null });
  try { return await fn(); } catch (e: any) {
    if (e instanceof Cancel) set((s) => ({ done: { ...s.done, [job]: { ok: false, text: tx('Đã dừng. Phần đã làm xong vẫn được giữ.'), at: Date.now() } } }));
    else { toast(e.message ?? String(e), 'error'); finish(job, false, e.message ?? String(e)); }
    return undefined;
  } finally { setBusy(job, null); }
}
export const guard = async (fn: () => Promise<unknown>) => { try { await fn(); } catch (e: any) { if (!(e instanceof Cancel)) toast(e.message ?? String(e), 'error'); } };

// ---------- Video ----------
const BUSY: Record<string, string> = { asr: tx('nghe phụ đề'), translate: tx('dịch'), cast: tx('nhận diện nhân vật'), tts: tx('tạo giọng đọc'), export: tx('xuất video') };
/** Đang có việc chạy cho video hiện tại thì chưa đổi sang video khác, kẻo kết quả rơi nhầm chỗ. */
export const occupied = (then = tx('mở video khác')) => { const k = Object.keys(BUSY).find((j) => get().busy[j]); if (k) toast(tx`Đang ${BUSY[k]} cho video này. Chờ xong hoặc bấm Dừng rồi hãy ${then}.`, 'error'); return !!k; };
/** Phiên mới: bỏ phụ đề, bản dịch, tên file dự án của video cũ; giữ kiểu chữ và các cài đặt quen dùng. */
export function freshSession() {
  set({ picked: null, src: [], dst: [], parts: [], series: null, brief: undefined, file: null, sel: null, clips: {}, done: {}, dirty: false, tab: 'cue', style: { ...get().style, show: 'dst' } });
  resetHistory();
  clearTimeout(saveTimer); call('autosave', null).catch(() => {});
}
/** Mở video để làm. Trả về true khi video đã mở. Đang có phụ đề của video khác thì hỏi trước. */
export async function openVideo(path?: string | null): Promise<boolean> {
  if (occupied()) return false;
  const f = path ?? (await call<string | null>('pick', 'video')), s = get();
  if (!f) return false;
  const started = async () => {
    // Đã từng làm video này: mở lại dự án cũ thay vì làm từ đầu
    const file = f.replace(/\.[^.\\/]+$/, '') + '.phude';
    if (await call<boolean>('exists', file).catch(() => false)) toast(tx('Video này đã có dự án lưu bên cạnh.'), 'info', { label: tx('Mở dự án đó'), run: () => openProject(file) });
  };
  if ((!s.src.length && !s.dst.length) || !s.videoPath || s.videoPath === f) {
    if (!s.src.length && !s.dst.length && s.videoPath !== f) freshSession();
    const ok = await loadVideo(f);
    if (ok && !get().src.length) started();
    return ok;
  }
  return new Promise((done) => {
    const fresh = async () => { if (await loadVideo(f, freshSession)) { started(); done(true); } else done(false); };
    const save = async () => { await saveProject(); if (get().dirty) return done(false); await fresh(); };
    const swap = { label: tx('Chỉ đổi hình, giữ phụ đề'), run: async () => { set({ file: null }); done(await loadVideo(f)); } };
    set({ ask: { title: tx`Làm video "${baseName(f)}"?`, body: s.dirty ? tx('Phụ đề của video đang mở chưa lưu.') : tx('Phụ đề của video đang mở đã lưu, sẽ được đóng lại.'), options: [swap,
      ...(s.dirty ? [{ label: tx('Không lưu, làm mới'), run: fresh }, { label: tx('Lưu rồi làm mới'), primary: true, run: save }] : [{ label: tx('Làm video mới'), primary: true, run: fresh }])] } });
  });
}
/** Việc nền của video trước còn chạy thì dừng hẳn rồi mới làm cho video mới. */
async function settle(job: string) { if (get().busy[job]) call('cancel', job); while (get().busy[job]) await new Promise((r) => setTimeout(r, 40)); }
/** before: chạy khi video đã đọc được, ngay trước khi thay. Video hỏng thì phiên cũ còn nguyên. */
async function loadVideo(f: string, before?: () => void): Promise<boolean> {
  const info = await task('open', tx('Đang mở video'), () => call<VideoInfo>('openVideo', f));
  if (!info) return false;
  before?.();
  set({ video: info, videoPath: f, playSrc: f, peaks: null, energy: null, dirty: true });
  clock.set(0);
  if (!/^(aac|mp3|opus|vorbis|flac|pcm.*)$/.test(info.acodec ?? 'aac') || !/^(h264|vp8|vp9|av1|hevc)$/.test(info.vcodec)) makeProxy();
  const texts = info.subs.filter((s) => s.text);
  if (texts.length && !get().src.length)
    toast(tx`Video có sẵn ${texts.length} phụ đề bên trong.`, 'info', { label: tx('Lấy làm phụ đề gốc'), run: () => pickEmbedded(info) });
  readSound(f, info);
  return true;
}
async function readSound(f: string, info: VideoInfo) {
  await settle('analyze');
  if (info.acodec && get().videoPath === f) {
    const a = await task('analyze', tx('Đang đọc âm thanh'), () => call('analyze', f, info.duration));
    if (a && get().videoPath === f) set({ peaks: a.peaks, energy: a.energy });
  }
}
function pickEmbedded(info: VideoInfo) {
  const load = (i: number) => guard(async () => useAsSource(parseSubtitles(await call<string>('extractSub', info.path, i))));
  const texts = info.subs.filter((s) => s.text);
  if (texts.length === 1) return void load(texts[0].index);
  set({ ask: { title: tx('Chọn phụ đề trong video'), options: texts.map((s) => ({ label: [s.lang, s.title].filter(Boolean).join(', ') || tx`Phụ đề ${s.index + 1}`, run: () => load(s.index) })) } });
}
let proxying = '';
/** Trình phát không đọc được định dạng gốc: tạo bản xem trước nhẹ. Khi xuất vẫn dùng video gốc. */
export async function makeProxy() {
  const v = get().video;
  if (!v || proxying === v.path || get().playSrc !== v.path) return;
  proxying = v.path;
  await settle('proxy');
  toast(tx('Định dạng này không phát trực tiếp được, đang tạo bản xem trước. Khi xuất vẫn dùng video gốc.'));
  const p = await task('proxy', tx('Tạo bản xem trước'), () => call<string>('proxy', v));
  if (proxying === v.path) proxying = '';
  if (p && get().videoPath === v.path) set({ playSrc: p });
}

// ---------- Phụ đề ----------
function useAsSource(cues: Cue[], parts: Part[] = [], note = '') {
  if (!cues.length) throw new Error(tx('Không đọc được câu phụ đề nào trong file này.'));
  const s = get();
  const show = s.dst.length ? s.style.show : 'src';
  edit({ src: cues, parts, dst: s.dst.length ? s.dst.map((d) => ({ ...d, srcIds: [] })) : [], style: { ...s.style, show } });
  // Có sẵn bản dịch từ trước thì nối lại với phụ đề gốc mới
  if (s.dst.length) attachTranslation(s.dst.map((d) => ({ text: d.text, start: d.start, end: d.end })));
  set({ sel: { track: 'src', id: cues[0].id }, ...(parts.length > 1 ? { tab: 'timing' as Tab } : {}) });
  toast(note || tx`Đã nạp ${cues.length} câu gốc.`);
}

const fileName = (f: string) => f.replace(/^.*[\\/]/, '');
const readParts = async (paths: string[]): Promise<PartFile[]> => {
  const out: PartFile[] = [];
  for (const p of paths) {
    const cues = parseSubtitles(await call('readText', p));
    if (!cues.length) throw new Error(tx`Không đọc được câu phụ đề nào trong "${fileName(p)}".`);
    out.push({ name: fileName(p), cues });
  }
  return byName(out);
};
/** Âm thanh của video đang mở; nếu còn đang đọc thì chờ xong, vì cần nó để dò vị trí từng phần. */
async function soundReady(): Promise<Float32Array | null> {
  if (get().busy.analyze || get().busy.open) await task('parts', tx('Chờ đọc xong âm thanh để xếp các phần phụ đề'), async () => {
    while (get().busy.analyze || get().busy.open) await new Promise((r) => setTimeout(r, 150));
  });
  return get().energy;
}
const describe = (p: { how: Part['how'] }[]) => (p.some((x) => x.how === 'guess') ? tx('Có phần chưa chắc vị trí, kiểm tra trong thẻ Căn giờ.') : p.some((x) => x.how === 'sound') ? tx('Đã đặt đúng chỗ theo tiếng nói trong video.') : tx('Giờ của các file đã nối tiếp nhau nên giữ nguyên.'));

/** Nạp nhiều file phụ đề gốc cho một video. append: nối vào sau phụ đề đang có. */
async function joinSource(paths: string[], append = false) {
  const files = await readParts(paths), energy = await soundReady(), s = get();
  const placed = placeParts(files, energy, 20, s.video?.duration ?? 0, append ? s.src : []);
  const cues = placed.flatMap((p) => p.cues), info: Part[] = placed.map(({ name, how }) => ({ name, how }));
  if (!append) return useAsSource(cues, info, tx`Đã nối ${files.length} file, ${cues.length} câu. ${describe(placed)}`);
  // Phụ đề đang có có thể đã gồm nhiều phần: đánh số phần mới tiếp theo
  const had: Part[] = s.parts.length ? s.parts : [{ name: tx('Phần đang có'), how: 'keep' }];
  edit({
    src: [...s.src.map((c) => ({ ...c, part: c.part ?? 0 })), ...placed.flatMap((p, i) => p.cues.map((c) => ({ ...c, part: had.length + i })))],
    parts: [...had, ...info],
  });
  set({ tab: 'timing', sel: { track: 'src', id: cues[0].id } });
  toast(tx`Đã nối thêm ${cues.length} câu. ${describe(placed)}`);
}

export async function openSource(path?: string | string[] | null) {
  const paths = path ? [path].flat() : await call<string[]>('pickMany', 'sub');
  if (!paths.length) return;
  const load = () => guard(async () => (paths.length > 1 ? joinSource(paths) : useAsSource(parseSubtitles(await call('readText', paths[0])))));
  if (!get().src.length) return load();
  set({ ask: { title: tx('Đã có phụ đề gốc'), body: tx('Nối tiếp khi video này dùng nhiều file phụ đề (phần 1, phần 2...). Thay thì bản dịch đang có sẽ được ghép lại vào phụ đề mới. Đều hoàn tác được.'), options: [
    { label: tx('Thay'), run: load }, { label: tx('Nối tiếp phía sau'), primary: true, run: () => guard(() => joinSource(paths, true)) }] } });
}

/** Dời cả một phần: mọi câu gốc của phần đó và bản dịch của chúng. */
export function shiftPart(part: number, ms: number, how: Part['how'] = 'user') {
  if (!ms) return;
  const s = get(), ids = new Set(s.src.filter((c) => (c.part ?? 0) === part).map((c) => c.id));
  const mv = <T extends Cue>(c: T): T => ({ ...c, start: Math.max(0, c.start + ms), end: Math.max(1, c.end + ms) });
  edit({ src: s.src.map((c) => (ids.has(c.id) ? mv(c) : c)), dst: s.dst.map((d) => (d.srcIds.some((x) => ids.has(x)) ? mv(d) : d)), parts: s.parts.map((p, i) => (i === part ? { ...p, how } : p)) }, 'part' + part);
}
/** Dò lại vị trí một phần theo tiếng nói, trong khoảng giữa phần trước và phần sau. */
export function findPart(part: number) {
  const s = get(), of = (i: number) => s.src.filter((c) => (c.part ?? 0) === i), mine = of(part);
  if (!s.energy) return toast(tx('Cần mở video có tiếng và chờ đọc xong âm thanh.'), 'error');
  const lo = part ? Math.max(0, ...of(part - 1).map((c) => c.end)) : 0;
  const next = of(part + 1)[0]?.start ?? s.video!.duration;
  const g = locate(s.energy, mine, 20, lo - mine[0].start - 5000, next - mine[mine.length - 1].end + 5000);
  if (!g || g.confidence < 0.5) return toast(tx('Chưa dò ra chỗ khớp rõ ràng. Dừng video ngay lúc câu đầu của phần này được nói, rồi bấm "Câu đầu ở vị trí phát".'), 'error');
  if (Math.abs(g.offset) < 60) { set({ parts: s.parts.map((p, i) => (i === part ? { ...p, how: 'sound' } : p)) }); return toast(tx('Phần này đã khớp với tiếng nói.')); }
  shiftPart(part, g.offset, 'sound'); toast(tx`Đã dời phần ${part + 1} đi ${(g.offset / 1000).toFixed(1)} giây cho khớp tiếng nói.`);
}
/** only: chỉ ghép vào các câu gốc này, giữ bản dịch của những câu còn lại. */
export function attachTranslation(inc: Incoming[], only?: Cue[]) {
  const s = get(), src = only ?? s.src;
  const r = alignTranslation(src, inc, s.fit);
  edit({ dst: only ? [...s.dst, ...r.dst] : r.dst, style: { ...s.style, show: s.style.show === 'src' ? 'dst' : s.style.show } });
  const n = r.dst.length;
  toast(r.oneToOne ? tx`Đã ghép ${inc.length} câu dịch theo giờ câu gốc${n > inc.length ? tx`, ngắt câu dài thành ${n} câu` : ''}.`
    : tx`Bản dịch có ${inc.length} câu, gốc có ${src.length} câu. Đã ghép theo độ dài và mốc giờ${r.untranslated ? tx`, còn ${r.untranslated} câu gốc chưa có bản dịch` : ''}. Nên lướt lại một lượt.`);
}
export async function openTranslation(path?: string | string[] | null) {
  const paths = path ? [path].flat() : await call<string[]>('pickMany', 'sub');
  if (!paths.length) return;
  const run = (append: boolean) => guard(async () => {
    const files: { name: string; inc: Incoming[]; timed: boolean }[] = [];
    for (const f of paths) {
      const raw = await call<string>('readText', f), cues = parseSubtitles(raw);
      const inc: Incoming[] = cues.length ? cues : raw.replace(/^\uFEFF/, '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean).map((text) => ({ text }));
      if (!inc.length) throw new Error(tx`"${fileName(f)}" không có câu nào.`);
      files.push({ name: fileName(f), inc, timed: cues.length > 0 });
    }
    const list = byName(files), s = get(), timed = list.every((f) => f.timed), asCues = list.map((f) => ({ name: f.name, cues: f.inc as Cue[] }));
    if (!s.src.length) {
      if (!timed) throw new Error(tx('Bản dịch này không có mốc giờ. Mở phụ đề gốc trước để lấy giờ.'));
      const many = list.length > 1 || append;
      const cues = many ? placeParts(asCues, await soundReady(), 20, s.video?.duration ?? 0, append ? s.dst : []).flatMap((p) => p.cues) : asCues[0].cues;
      edit({ dst: [...(append ? s.dst : []), ...cues.map((c) => ({ ...c, srcIds: [] }))], style: { ...s.style, show: 'dst' } });
      return toast(tx`Đã nạp ${cues.length} câu dịch${many ? tx(', nối theo thứ tự các file') : tx(' theo giờ trong file. Mở thêm phụ đề gốc nếu muốn căn theo gốc')}.`);
    }
    // Chỉ ghép vào những câu gốc chưa có bản dịch khi nối thêm
    const taken = new Set(append ? s.dst.flatMap((d) => d.srcIds) : []), open = s.src.filter((c) => !taken.has(c.id));
    if (!open.length) throw new Error(tx('Mọi câu gốc đều đã có bản dịch. Chọn "Thay" nếu muốn dùng file này.'));
    const same = list.reduce((n, f) => n + f.inc.length, 0) === open.length;
    // Giờ của phần 2 thường đếm lại từ 0: dò theo nhịp của phụ đề gốc
    const inc = timed && !same && (list.length > 1 || append)
      ? placeParts(asCues, energyOf(open, 20), 20, open[open.length - 1].end + 3000, append ? s.src.filter((c) => taken.has(c.id) && c.end <= open[0].start) : []).flatMap((p) => p.cues)
      : list.flatMap((f) => f.inc);
    attachTranslation(inc, append ? open : undefined);
  });
  const s = get();
  if (!s.dst.length) return run(false);
  set({ ask: { title: tx('Đã có bản dịch'), body: tx('Nối tiếp khi bản dịch chia làm nhiều file. Đều hoàn tác được.'), options: [{ label: tx('Thay'), run: () => run(false) }, { label: tx('Nối tiếp phía sau'), primary: true, run: () => run(true) }] } });
}

export const listOf = (t: Track): (Cue | DstCue)[] => (t === 'src' ? get().src : get().dst);

/** Sửa một câu. Đổi giờ câu gốc thì các câu dịch của nó (chưa khóa) co giãn theo. */
export function patchCue(track: Track, id: string, p: Partial<DstCue>, key = '') {
  const s = get();
  if (track === 'dst') {
    const timed = p.start != null || p.end != null;
    edit({ dst: s.dst.map((c) => (c.id === id ? { ...c, ...(timed ? { locked: true } : {}), ...(p.text != null ? { mine: true, rough: undefined } : {}), ...p } : c)) }, key);
    return;
  }
  const before = new Map(s.src.map((c) => [c.id, c]));
  const src = s.src.map((c) => (c.id === id ? { ...c, ...p, id: c.id, ...(p.text != null ? { unsure: undefined } : {}) } : c));
  let dst = s.dst;
  if (p.start != null || p.end != null) {
    const after = new Map(src.map((c) => [c.id, c]));
    dst = dst.map((d) => {
      if (!d.srcIds.includes(id) || d.locked) return d;
      const a = sourceRange(d.srcIds, before)!, b = sourceRange(d.srcIds, after)!;
      const k = (b[1] - b[0]) / Math.max(1, a[1] - a[0]);
      return { ...d, start: Math.round(b[0] + (d.start - a[0]) * k), end: Math.round(b[0] + (d.end - a[0]) * k) };
    });
  }
  edit({ src: src as Cue[], dst }, key);
}
export function removeCue(track: Track, id: string) {
  const s = get();
  if (track === 'dst') edit({ dst: s.dst.filter((c) => c.id !== id) });
  else edit({ src: s.src.filter((c) => c.id !== id), dst: s.dst.map((d) => (d.srcIds.includes(id) ? { ...d, srcIds: d.srcIds.filter((x) => x !== id) } : d)) });
  set({ sel: null });
}
/** Xóa nhiều dòng một lần. Xóa câu gốc thì bản dịch của nó đi theo. */
export function removeCues(ids: Set<string>) {
  const s = get(), gone = new Set(s.src.filter((c) => ids.has(c.id)).map((c) => c.id));
  const src = s.src.filter((c) => !gone.has(c.id)), dst = s.dst.flatMap((d) => {
    if (ids.has(d.id)) return [];
    const left = d.srcIds.filter((x) => !gone.has(x));
    return left.length === d.srcIds.length ? [d] : left.length ? [{ ...d, srcIds: left }] : [];
  });
  const n = s.src.length - src.length + s.dst.length - dst.length;
  if (!n) return;
  edit({ src, dst }); set({ sel: null, picked: null });
  toast(tx`Đã xóa ${n} dòng.`, 'info', { label: tx('Hoàn tác'), run: undo });
}
export const familyOf = (s: Pick<State, 'src' | 'dst' | 'sel'>) => {
  if (!s.sel) return { src: [] as Cue[], dst: [] as DstCue[] };
  if (s.sel.track === 'src') return { src: s.src.filter((c) => c.id === s.sel!.id), dst: s.dst.filter((d) => d.srcIds.includes(s.sel!.id)) };
  const me = s.dst.find((d) => d.id === s.sel!.id);
  if (!me) return { src: [], dst: [] };
  return { src: s.src.filter((c) => me.srcIds.includes(c.id)), dst: s.dst.filter((d) => groupKey(d) === groupKey(me)) };
};

export const setStyle = (p: Partial<StyleSet>, key = 'style') => edit({ style: { ...get().style, ...p } }, key);
export const setDub = (p: Partial<DubSettings>, key = 'dub') => edit({ dub: { ...get().dub, ...p } }, key);
export const setFit = (p: Partial<FitOptions>) => edit({ fit: { ...get().fit, ...p } }, 'fit');

// ---------- Dự án ----------
const serialize = () => { const { src, dst, style, dub, fit, parts, series, brief, videoPath } = get(); return JSON.stringify({ version: 1, videoPath, src, dst, style, dub, fit, parts, series, brief } satisfies Project); };
export async function saveProject(as = false) {
  const s = get();
  const f = (!as && s.file) || (await call<string | null>('pickSave', 'project', (s.videoPath ? s.videoPath.replace(/\.[^.\\/]+$/, '') : tx('Dự án mới')) + '.phude'));
  if (!f) return;
  await guard(async () => {
    await call('writeText', f, serialize());
    await call('autosave', null);
    set({ file: f, dirty: false });
    toast(tx('Đã lưu dự án.'));
  });
}
async function load(text: string, file: string | null) {
  let p: Project;
  try { p = JSON.parse(text); if (!Array.isArray(p.src) || !Array.isArray(p.dst)) throw 0; } catch { throw new Error(tx('File dự án bị hỏng hoặc không đúng định dạng.')); }
  const d = defaultStyle();
  set({
    src: p.src, dst: p.dst, videoPath: null, video: null, playSrc: null, peaks: null, energy: null, sel: null, picked: null, clips: {}, done: {},
    style: { ...d, ...p.style, dst: { ...d.dst, ...p.style?.dst }, src: { ...d.src, ...p.style?.src } },
    dub: { ...defaultDub(), ...p.dub }, fit: { ...defaultFit(), ...p.fit }, parts: p.parts ?? [], series: p.series ?? null, brief: p.brief, file,
  });
  resetHistory();
  if (p.videoPath) await loadVideo(p.videoPath);
  set({ dirty: !file });
  const items = dubUnits(get().src, get().dst, get().dub).map((u) => clipKey(u, get().dub));
  const clips = await call<DubClip[]>('cachedClips', items);
  set({ clips: Object.fromEntries(clips.map((c) => [c.key, c])) });
}
/** Đóng hẳn dự án đang mở để việc chạy nền được sửa file của nó. */
export function closeProject() { freshSession(); set({ video: null, videoPath: null, playSrc: null, peaks: null, energy: null, dirty: false }); }
export async function openProject(path?: string | null) {
  if (occupied()) return;
  const f = path ?? (await call<string | null>('pick', 'project'));
  if (f) await guard(async () => load(await call('readText', f), f));
}
/** Đổi ngôn ngữ: nạp lại giao diện, rồi mở lại đúng việc đang làm. */
export async function switchLang(to: Lang) {
  if (occupied(tx('đổi ngôn ngữ'))) return;
  const s = get(), work = s.src.length || s.dst.length || s.videoPath;
  await guard(async () => {
    if (work) {
      await call('autosave', serialize());
      sessionStorage.setItem('tiep', JSON.stringify({ file: s.file, dirty: s.dirty, tab: s.tab, sel: s.sel, t: clock.t }));
    }
    localStorage.setItem('lang', to);
    await call('setLang', to);
    await call('reload');
  });
}
async function resumeAfterSwitch(): Promise<boolean> {
  const raw = sessionStorage.getItem('tiep');
  if (!raw) return false;
  sessionStorage.removeItem('tiep');
  const was = JSON.parse(raw), text = await call<string | null>('readAutosave');
  if (!text) return false;
  await guard(async () => {
    await load(text, was.file);
    set({ dirty: was.dirty, tab: was.tab, sel: was.sel });
    if (!was.dirty) await call('autosave', null);
    setTimeout(() => clock.seek(was.t), 300);
  });
  return true;
}
export async function offerRecovery() {
  if (await resumeAfterSwitch()) return;
  const t = await call<string | null>('readAutosave');
  if (!t) return;
  set({ ask: { title: tx('Khôi phục bản nháp chưa lưu?'), body: tx('Lần trước ứng dụng đóng khi dự án còn thay đổi chưa lưu.'), options: [
    { label: tx('Khôi phục'), primary: true, run: () => guard(() => load(t, null)) }, { label: tx('Bỏ bản nháp'), run: () => guard(() => call('autosave', null)) }] } });
}
let saveTimer = 0;
useApp.subscribe((s, p) => {
  if (s.dirty !== p.dirty) call('setDirty', s.dirty && (s.src.length > 0 || s.dst.length > 0));
  if (s.dirty && (s.src !== p.src || s.dst !== p.dst || s.style !== p.style || s.dub !== p.dub || s.series !== p.series)) {
    clearTimeout(saveTimer);
    saveTimer = window.setTimeout(() => { if (get().dirty) call('autosave', serialize()).catch(() => {}); }, 1500);
  }
});
on('progress', (job: string, raw: string, p: number) => {
  const label = tr(raw);
  const b = get().busy[job];
  // Mỗi chặng (tải, giải nén, nghe) có thời gian còn lại tính riêng
  if (b) setBusy(job, { label, p, since: b.label.split(',')[0] === label.split(',')[0] ? b.since : Date.now() });
});
export const projectName = () => { const s = get(); return s.file ? baseName(s.file) : s.video ? baseName(s.video.path) : tx('Dự án mới'); };
