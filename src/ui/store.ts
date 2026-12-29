import { create } from 'zustand';
import { Cue, DstCue, DubClip, DubSettings, emptyProject, defaultStyle, defaultDub, defaultFit, FitOptions, Project, StyleSet, Track, VideoInfo } from '../core/types';
import { groupKey, sourceRange } from '../core/fit';
import { baseName, call, Cancel, on } from './native';
import { parseSubtitles } from '../core/srt';
import { alignTranslation, Incoming } from '../core/align';
import { clipKey, dubUnits } from '../core/dub';

/** Đồng hồ phát nằm ngoài React để không vẽ lại cả giao diện 60 lần mỗi giây. */
export const clock = {
  t: 0, playing: false,
  seek: (_ms: number) => {}, toggle: () => {}, playRange: (_a: number, _b: number) => {},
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
  tab: Tab;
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
  ...emptyProject(), file: null, video: null, playSrc: null, peaks: null, energy: null, sel: null, tab: 'cue',
  clips: {}, busy: {}, done: {}, toasts: [], ask: null, exporting: false, dirty: false, canUndo: false, canRedo: false,
}));
export const get = useApp.getState;
export const set = useApp.setState;

// ---------- Hoàn tác ----------
type Snap = Pick<State, 'src' | 'dst' | 'style' | 'dub' | 'fit'>;
const snap = (): Snap => { const { src, dst, style, dub, fit } = get(); return { src, dst, style, dub, fit }; };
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
  set((s) => ({ toasts: [...s.toasts.slice(-1), { id, kind, text, action }] }));
  setTimeout(() => dismiss(id), kind === 'error' ? 12000 : action ? 9000 : 4500);
}
export const dismiss = (id: number) => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) }));
export const setBusy = (job: string, b: Omit<Busy, 'job'> | null) => set((s) => {
  const busy = { ...s.busy };
  if (b) busy[job] = { since: s.busy[job]?.since ?? Date.now(), job, ...b }; else delete busy[job];
  return { busy };
});
/** Ghi lại kết quả trên thẻ và báo của Windows nếu người dùng đang ở cửa sổ khác. */
export function finish(job: string, ok: boolean, text: string) {
  set((s) => ({ done: { ...s.done, [job]: { ok, text, at: Date.now() } } }));
  if (!document.hasFocus()) try { new Notification('PhuDe Studio', { body: text }); } catch { /* máy chặn thông báo */ }
}
/** Bọc một việc: hiện tiến độ, báo lỗi, im lặng khi người dùng tự hủy. */
export async function task<T>(job: string, label: string, fn: () => Promise<T>): Promise<T | undefined> {
  setBusy(job, null);
  set((s) => { const done = { ...s.done }; delete done[job]; return { done }; });
  setBusy(job, { label, p: null });
  try { return await fn(); } catch (e: any) {
    if (e instanceof Cancel) set((s) => ({ done: { ...s.done, [job]: { ok: false, text: 'Đã dừng. Phần đã làm xong vẫn được giữ.', at: Date.now() } } }));
    else { toast(e.message ?? String(e), 'error'); finish(job, false, e.message ?? String(e)); }
    return undefined;
  } finally { setBusy(job, null); }
}
export const guard = async (fn: () => Promise<unknown>) => { try { await fn(); } catch (e: any) { if (!(e instanceof Cancel)) toast(e.message ?? String(e), 'error'); } };

// ---------- Video ----------
export async function openVideo(path?: string | null) {
  const f = path ?? (await call<string | null>('pick', 'video'));
  if (!f) return;
  const info = await task('open', 'Đang mở video', () => call<VideoInfo>('openVideo', f));
  if (!info) return;
  set({ video: info, videoPath: f, playSrc: f, peaks: null, energy: null, dirty: true });
  clock.set(0);
  if (!/^(aac|mp3|opus|vorbis|flac|pcm.*)$/.test(info.acodec ?? 'aac') || !/^(h264|vp8|vp9|av1|hevc)$/.test(info.vcodec)) makeProxy();
  const texts = info.subs.filter((s) => s.text);
  if (texts.length && !get().src.length)
    toast(`Video có sẵn ${texts.length} phụ đề bên trong.`, 'info', { label: 'Lấy làm phụ đề gốc', run: () => pickEmbedded(info) });
  if (info.acodec) {
    const a = await task('analyze', 'Đang đọc âm thanh', () => call('analyze', f, info.duration));
    if (a && get().videoPath === f) set({ peaks: a.peaks, energy: a.energy });
  }
}
function pickEmbedded(info: VideoInfo) {
  const load = (i: number) => guard(async () => useAsSource(parseSubtitles(await call<string>('extractSub', info.path, i))));
  const texts = info.subs.filter((s) => s.text);
  if (texts.length === 1) return void load(texts[0].index);
  set({ ask: { title: 'Chọn phụ đề trong video', options: texts.map((s) => ({ label: [s.lang, s.title].filter(Boolean).join(', ') || `Phụ đề ${s.index + 1}`, run: () => load(s.index) })) } });
}
let proxying = false;
/** Trình phát không đọc được định dạng gốc: tạo bản xem trước nhẹ. Khi xuất vẫn dùng video gốc. */
export async function makeProxy() {
  const v = get().video;
  if (!v || proxying || get().playSrc !== v.path) return;
  proxying = true;
  toast('Định dạng này không phát trực tiếp được, đang tạo bản xem trước. Khi xuất vẫn dùng video gốc.');
  const p = await task('proxy', 'Tạo bản xem trước', () => call<string>('proxy', v));
  proxying = false;
  if (p && get().videoPath === v.path) set({ playSrc: p });
}

// ---------- Phụ đề ----------
function useAsSource(cues: Cue[]) {
  if (!cues.length) throw new Error('Không đọc được câu phụ đề nào trong file này.');
  const s = get();
  const show = s.dst.length ? s.style.show : 'src';
  edit({ src: cues, dst: s.dst.length ? s.dst.map((d) => ({ ...d, srcIds: [] })) : [], style: { ...s.style, show } });
  // Có sẵn bản dịch từ trước thì nối lại với phụ đề gốc mới
  if (s.dst.length) attachTranslation(s.dst.map((d) => ({ text: d.text, start: d.start, end: d.end })));
  set({ sel: { track: 'src', id: cues[0].id } });
  toast(`Đã nạp ${cues.length} câu gốc.`);
}
export async function openSource(path?: string | null) {
  const f = path ?? (await call<string | null>('pick', 'sub'));
  if (!f) return;
  await guard(async () => {
    const cues = parseSubtitles(await call('readText', f));
    if (get().src.length) set({ ask: { title: 'Thay phụ đề gốc hiện tại?', body: 'Bản dịch đang có sẽ được ghép lại vào phụ đề mới. Có thể hoàn tác.', options: [{ label: 'Thay', primary: true, run: () => guard(async () => useAsSource(cues)) }] } });
    else useAsSource(cues);
  });
}
export function attachTranslation(inc: Incoming[]) {
  const s = get();
  const r = alignTranslation(s.src, inc, s.fit);
  edit({ dst: r.dst, style: { ...s.style, show: s.style.show === 'src' ? 'dst' : s.style.show } });
  const n = r.dst.length;
  toast(r.oneToOne ? `Đã ghép ${inc.length} câu dịch theo giờ câu gốc${n > inc.length ? `, ngắt câu dài thành ${n} câu` : ''}.`
    : `Bản dịch có ${inc.length} câu, gốc có ${s.src.length} câu. Đã ghép theo độ dài và mốc giờ${r.untranslated ? `, còn ${r.untranslated} câu gốc chưa có bản dịch` : ''}. Nên lướt lại một lượt.`);
}
export async function openTranslation(path?: string | null) {
  const f = path ?? (await call<string | null>('pick', 'sub'));
  if (!f) return;
  await guard(async () => {
    const raw = await call<string>('readText', f);
    const cues = parseSubtitles(raw);
    const inc: Incoming[] = cues.length ? cues : raw.replace(/^\uFEFF/, '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean).map((text) => ({ text }));
    if (!inc.length) throw new Error('File bản dịch trống.');
    if (get().src.length) attachTranslation(inc);
    else if (cues.length) {
      edit({ dst: cues.map((c) => ({ ...c, srcIds: [] })), style: { ...get().style, show: 'dst' } });
      toast(`Đã nạp ${cues.length} câu dịch theo giờ trong file. Mở thêm phụ đề gốc nếu muốn căn theo gốc.`);
    } else throw new Error('Bản dịch này không có mốc giờ. Mở phụ đề gốc trước để lấy giờ.');
  });
}

export const listOf = (t: Track): (Cue | DstCue)[] => (t === 'src' ? get().src : get().dst);

/** Sửa một câu. Đổi giờ câu gốc thì các câu dịch của nó (chưa khóa) co giãn theo. */
export function patchCue(track: Track, id: string, p: Partial<DstCue>, key = '') {
  const s = get();
  if (track === 'dst') {
    const timed = p.start != null || p.end != null;
    edit({ dst: s.dst.map((c) => (c.id === id ? { ...c, ...(timed ? { locked: true } : {}), ...p } : c)) }, key);
    return;
  }
  const before = new Map(s.src.map((c) => [c.id, c]));
  const src = s.src.map((c) => (c.id === id ? { ...c, ...p, id: c.id } : c));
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
const serialize = () => { const { src, dst, style, dub, fit, videoPath } = get(); return JSON.stringify({ version: 1, videoPath, src, dst, style, dub, fit } satisfies Project); };
export async function saveProject(as = false) {
  const s = get();
  const f = (!as && s.file) || (await call<string | null>('pickSave', 'project', (s.videoPath ? s.videoPath.replace(/\.[^.\\/]+$/, '') : 'Dự án mới') + '.phude'));
  if (!f) return;
  await guard(async () => {
    await call('writeText', f, serialize());
    await call('autosave', null);
    set({ file: f, dirty: false });
    toast('Đã lưu dự án.');
  });
}
async function load(text: string, file: string | null) {
  let p: Project;
  try { p = JSON.parse(text); if (!Array.isArray(p.src) || !Array.isArray(p.dst)) throw 0; } catch { throw new Error('File dự án bị hỏng hoặc không đúng định dạng.'); }
  const d = defaultStyle();
  set({
    src: p.src, dst: p.dst, videoPath: null, video: null, playSrc: null, peaks: null, energy: null, sel: null, clips: {}, done: {},
    style: { ...d, ...p.style, dst: { ...d.dst, ...p.style?.dst }, src: { ...d.src, ...p.style?.src } },
    dub: { ...defaultDub(), ...p.dub }, fit: { ...defaultFit(), ...p.fit }, file,
  });
  resetHistory();
  if (p.videoPath) await openVideo(p.videoPath);
  set({ dirty: !file });
  const items = dubUnits(get().src, get().dst, get().dub).map((u) => clipKey(u, get().dub));
  const clips = await call<DubClip[]>('cachedClips', items);
  set({ clips: Object.fromEntries(clips.map((c) => [c.key, c])) });
}
export async function openProject(path?: string | null) {
  const f = path ?? (await call<string | null>('pick', 'project'));
  if (f) await guard(async () => load(await call('readText', f), f));
}
export async function offerRecovery() {
  const t = await call<string | null>('readAutosave');
  if (!t) return;
  set({ ask: { title: 'Khôi phục bản nháp chưa lưu?', body: 'Lần trước ứng dụng đóng khi dự án còn thay đổi chưa lưu.', options: [
    { label: 'Khôi phục', primary: true, run: () => guard(() => load(t, null)) }, { label: 'Bỏ bản nháp', run: () => guard(() => call('autosave', null)) }] } });
}
let saveTimer = 0;
useApp.subscribe((s, p) => {
  if (s.dirty !== p.dirty) call('setDirty', s.dirty && (s.src.length > 0 || s.dst.length > 0));
  if (s.dirty && (s.src !== p.src || s.dst !== p.dst || s.style !== p.style || s.dub !== p.dub)) {
    clearTimeout(saveTimer);
    saveTimer = window.setTimeout(() => { if (get().dirty) call('autosave', serialize()).catch(() => {}); }, 1500);
  }
});
on('progress', (job: string, label: string, p: number) => { if (get().busy[job]) setBusy(job, { label, p }); });
export const projectName = () => { const s = get(); return s.file ? baseName(s.file) : s.video ? baseName(s.video.path) : 'Dự án mới'; };
