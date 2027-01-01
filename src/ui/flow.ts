import { create } from 'zustand';
import { tx } from '../core/i18n';
import { at, Gates, isHuman, Item, LAST, resumeAt, stageOf, Step, STEP, uniqueNames } from '../core/flow';
import { codesOf } from '../core/folder';
import { isSound } from '../core/sound';
import { Project } from '../core/types';
import { toSrt } from '../core/srt';
import { BatchOptions, borrow, castFile, freshProject, invoke, openForBatch, readProject, say, softVideo, source, stopBatch, translateFile, wasStopped } from './batch';
import { renderFrames } from './burn';
import { chime } from './chime';
import { learn } from './cast';
import { keepSounds } from './translate';
import { baseName, call, Cancel } from './native';
import { keep, pref } from './prefs';
import { closeProject, finish, get as app, openProject, saveProject, set as setApp, toast } from './store';

export interface FlowSetup {
  saveDir: string; outDir: string; lang: string; careful: boolean; engine: 'google' | 'gemini' | 'agent'; to: string; note: string; series: string;
  cast: boolean; media: boolean; pause: number[]; mode: 'soft' | 'burn'; /** Loại file khi in chữ lên hình */ box: 'mkv' | 'mp4'; crf: string; encoder: string; gentle: boolean; dropSound: boolean;
}
interface State extends FlowSetup { open: boolean; items: Item[]; running: boolean; label: string; p: number | null; /** Tập đang xử lý */ now: string; /** Tập đang mở để duyệt */ review: string | null; /** Đang chờ app AI bên ngoài dịch */ agent: string | null }

const KEYS = ['saveDir', 'outDir', 'lang', 'careful', 'engine', 'to', 'note', 'series', 'cast', 'media', 'pause', 'mode', 'box', 'crf', 'encoder', 'gentle', 'dropSound', 'items'] as const;
const base = (): State => ({
  saveDir: '', outDir: '', lang: pref('asrLang', 'English'), careful: pref('asrMode', 'careful') === 'careful', engine: pref('engine', 'google') as FlowSetup['engine'], to: pref('to', 'vi'), note: pref('note', ''), series: 'auto',
  cast: pref('engine', 'google') !== 'google', media: pref('castMedia', '1') === '1', pause: [STEP.checkSource, STEP.checkCast, STEP.checkDst], mode: 'burn', box: 'mkv', crf: '16', encoder: 'cpu', gentle: true, dropSound: false,
  open: false, items: [], running: false, label: '', p: null, now: '', review: null, agent: null,
});
const kept = (): Partial<State> => { try { const k = JSON.parse(pref('flow', '{}')); if (!k.box) delete k.mode; /* bản 1.13.0 mặc định bật tắt được */ return k; } catch { return {}; } };
export const useFlow = create<State>(() => ({ ...base(), ...kept() }));
const set = useFlow.setState, get = useFlow.getState;
export const setup = (p: Partial<FlowSetup>) => { set(p); };
useFlow.subscribe((s, p) => { if (KEYS.some((k) => s[k] !== p[k])) keep('flow', JSON.stringify(Object.fromEntries(KEYS.map((k) => [k, s[k]])))); });
export const gates = (s: FlowSetup = get()): Gates => ({ pause: s.pause, cast: s.cast });
const patch = (path: string, p: Partial<Item>) => set((s) => ({ items: s.items.map((i) => (i.path === path ? { ...i, ...p } : i)) }));
const sep = (dir: string) => (dir.includes('\\') ? '\\' : '/');
export const stage = (s: State = get()) => stageOf(s.items, gates(s));

/** Thêm video vào loạt. Dự án đã có trong thư mục lưu thì làm tiếp từ bước cũ. */
export async function addVideos(paths: string[]) {
  const s = get(), have = new Set(s.items.map((i) => i.path)), more = paths.filter((p) => !have.has(p)), names = uniqueNames(more, s.items.map((i) => i.name));
  const made: Item[] = [];
  for (const [k, path] of more.entries()) {
    const stem = path.replace(/\.\w+$/, '');
    let srt: string | null = null;
    for (const f of [...codesOf(s.lang).map((c) => `${stem}.${c}.srt`), `${stem}.srt`]) if (await call<boolean>('exists', f)) { srt = f; break; }
    made.push({ path, name: names[k], file: '', srt, done: 0, note: '' });
  }
  set((x) => ({ items: [...x.items, ...made].sort((a, b) => a.path.localeCompare(b.path, 'vi', { numeric: true })) }));
}
export const removeItem = (path: string) => set((s) => ({ items: s.items.filter((i) => i.path !== path) }));
/** Bỏ danh sách, giữ cài đặt. Mọi file đã lưu còn nguyên. */
export const clearFlow = () => set({ items: [], review: null, agent: null });

const options = async (s: FlowSetup): Promise<BatchOptions> => {
  const { LANGS } = await import('./Panels'), { ASR_LANGS } = await import('./Asr'), { styleOf } = await import('./translate');
  const l = LANGS.find((x) => x[0] === s.to)!, eng = (ASR_LANGS.find((x) => x[0] === s.lang) ?? ASR_LANGS[0])[2];
  // Nhận diện luôn qua Gemini, kể cả khi bước dịch dùng cách khác
  return { asr: { langName: s.lang, engine: eng, careful: s.lang === 'English' && s.careful }, tr: { engine: s.engine === 'google' ? 'google' : 'gemini', from: 'auto', to: s.to, toName: l[1], model: pref('model', 'gemini-3.7-flash'), note: s.note, ...styleOf() }, lang3: l[2], series: s.series === 'none' ? 'none' : s.series, media: s.media, output: 'srt', gentle: s.gentle };
};
const fileOf = (s: FlowSetup, i: Item) => `${s.saveDir}${sep(s.saveDir)}${i.name}.phude`;
const mine = (file: string | null) => !!file && get().items.some((i) => i.file === file);

/** Dự án của loạt đang mở trong khung chính: lưu rồi đóng, để máy được sửa file. Trả về false khi còn dự án khác chưa lưu. */
async function release(): Promise<boolean> {
  const a = app();
  if (!a.file && !a.src.length) return true;
  if (!mine(a.file)) { if (a.dirty && a.src.length) { toast(tx('Lưu dự án đang mở trước, rồi chạy tiếp.'), 'error'); return false; } return true; }
  if (a.dirty) { await saveProject(); if (app().dirty) return false; }
  closeProject();
  return true;
}

async function work(i: Item, step: Step, s: FlowSetup, o: BatchOptions) {
  const file = i.file || fileOf(s, i);
  if (step === STEP.source) {
    const v = await openForBatch(i.path);
    if (await call<boolean>('exists', file)) {
      const p = await readProject(file).catch(() => null);
      if (p?.videoPath === i.path) return patch(i.path, { file, done: resumeAt(p, s.to, gates(s)), note: tx`${p.src.length} câu, làm tiếp từ lần trước` });
      if (p) throw new Error(tx`Thư mục lưu đã có "${i.name}.phude" của một video khác. Chọn thư mục lưu khác.`);
    }
    const got = await source(i, v, o, true), p = freshProject(i.path, s.dropSound ? got.src.filter((c) => !isSound(c.text)) : got.src);
    if (s.series !== 'auto' && s.series !== 'none') p.series = s.series;
    await call('writeText', file, JSON.stringify(p));
    return patch(i.path, { file, done: step, note: tx`${p.src.length} câu, ${got.how}` });
  }
  const p = await readProject(file), save = () => call('writeText', file, JSON.stringify(p));
  if (step === STEP.cast) {
    const v = await openForBatch(i.path), added = await castFile(p, i.path, v.duration, o, save), k = p.src.filter((c) => c.who && c.who !== '?').length;
    return patch(i.path, { done: step, note: [tx`Biết người nói ở ${k} câu`, added ? tx`Thêm ${added} nhân vật vào bảng` : ''].filter(Boolean).join('. ') });
  }
  if (step === STEP.translate) {
    const r = await translateFile(p, s.cast ? o : { ...o, series: p.series ? o.series : 'none' }, save);
    if (r.empty) throw new Error(tx`Còn ${r.empty} câu chưa dịch được. Bấm thử lại để dịch nốt.`);
    return patch(i.path, { done: step, note: [tx`Đã dịch ${p.dst.length} câu`, r.left ? tx`${r.left} câu chưa trau chuốt` : ''].filter(Boolean).join('. ') });
  }
  const v = await openForBatch(i.path), ext = s.mode === 'soft' ? 'mkv' : s.box;
  let out = `${s.outDir}${sep(s.outDir)}${i.name}.phu-de.${ext}`;
  if (!p.dst.length) throw new Error(tx('Tập này chưa có bản dịch.'));
  for (let k = 2; out !== i.out && (await call<boolean>('exists', out)); k++) out = `${s.outDir}${sep(s.outDir)}${i.name}.phu-de (${k}).${ext}`;
  if (s.mode === 'soft') await softVideo(v, p, out, o.lang3); else {
    const id = await call<string>('exportBegin');
    try {
      say(tx('Vẽ phụ đề'), 0);
      const art = await renderFrames(id, { ...p, style: { ...p.style, show: p.style.show === 'src' ? 'dst' : p.style.show } }, v, wasStopped, (x) => say(tx('Vẽ phụ đề'), x));
      if (!art) throw new Cancel(tx('Đã dừng'));
      await invoke('export', 'exportRun', id, { video: v, output: out, mode: 'burn', codec: v.bitDepth > 8 ? 'hevc' : 'h264', crf: +s.crf + (v.bitDepth > 8 ? 1 : 0), encoder: s.encoder, ...art, dub: null, subs: [{ srt: toSrt(p.dst, p.fit), lang: o.lang3, title: tx('Bản dịch') }] });
    } finally { call('exportEnd', id); }
  }
  patch(i.path, { done: step, out, note: tx`Đã xuất ${baseName(out)}` });
}
const ASKS: Record<number, () => string> = {
  [STEP.checkSource]: () => tx('Đã lấy xong phụ đề gốc. Tới lượt bạn xem lại.'), [STEP.checkCast]: () => tx('Đã nhận diện xong. Tới lượt bạn xem lại nhân vật và xưng hô.'), [STEP.checkDst]: () => tx('Đã dịch xong tất cả. Xem lại một lượt rồi xuất video.'),
};

/** Chạy liền các bước máy làm được, tới khi gặp bước cần người dùng duyệt hoặc hết việc. */
export async function runFlow() {
  if (get().running || !(await release())) return;
  const s0 = get();
  set({ running: true, review: null, agent: null, label: tx('Đang chuẩn bị'), p: null });
  let halted = false, err = '';
  try {
    const o = await options(s0);
    await borrow(s0.gentle, (label, p) => set({ label, p }), async () => {
      const again = new Set<string>();
      for (let st = stage(); st && !isHuman(st); st = stage()) {
        if (st === STEP.translate && get().engine === 'agent') break;
        for (const i of at(get().items, st, gates())) {
          if (wasStopped()) { halted = true; return; }
          set({ now: i.path });
          try { await work(i, st, get(), o); } catch (e: any) {
            if (e instanceof Cancel || wasStopped()) { halted = true; return; }
            // Lỗi mạng hay AI quá tải: để cuối hàng thử lại một lần
            if (!again.has(i.path + st)) { again.add(i.path + st); patch(i.path, { note: e.message }); } else patch(i.path, { bad: e.message ?? String(e) });
          }
        }
      }
    });
  } catch (e: any) { err = e.message ?? String(e); }
  set({ running: false, label: '', p: null, now: '' });
  if (halted) return toast(tx('Đã dừng. Bấm Làm tiếp để chạy nốt.'));
  if (err) return finish('flow', false, err), toast(err, 'error');
  const st = stage(), bad = get().items.filter((i) => i.bad).length, tail = bad ? tx` Có ${bad} tập bị lỗi.` : '';
  if (st === STEP.translate) return startAgent();
  if (st) { const text = ASKS[st]() + tail; finish('flow-cho', true, text); chime('check'); } else if (get().items.length) finish('flow', !bad, tx`Xong tất cả ${get().items.filter((i) => i.done >= LAST).length} tập.${tail}`);
  set({ open: true });
}
export const stopFlow = () => { stopBatch(); };
export const retry = (path: string) => patch(path, { bad: undefined, note: '' });

// ---------- Duyệt ----------
/** Mở một tập trong khung chính để duyệt. */
export async function openItem(path: string) {
  const i = get().items.find((x) => x.path === path);
  if (!i?.file || !(await release())) return;
  await openProject(i.file);
  if (app().file !== i.file) return;
  const st = stage();
  setApp({ tab: st === STEP.checkCast ? 'translate' : 'cue' });
  set({ review: path, open: false });
}
/** Đánh dấu đã duyệt một tập (hoặc mọi tập đang chờ). Duyệt hết thì tự chạy tiếp. */
export async function approve(path?: string) {
  const st = stage();
  if (!st || !isHuman(st)) return;
  const a = app();
  if (mine(a.file) && a.dirty) { await saveProject(); if (app().dirty) return; }
  const wait = at(get().items, st, gates());
  for (const i of wait) if (!path || i.path === path) patch(i.path, { done: st });
  const left = at(get().items, st, gates());
  if (!left.length) { set({ review: null, open: true }); return runFlow(); }
  if (path) { const k = wait.findIndex((i) => i.path === path), next = wait.slice(k + 1).find((i) => left.some((l) => l.path === i.path)) ?? left[0]; await openItem(next.path); }
}
/** Xóa dòng tiếng động ở mọi tập đang chờ duyệt phụ đề gốc. Trả về số dòng đã xóa. */
export async function dropSounds(): Promise<number> {
  if (!(await release())) return 0;
  let n = 0;
  for (const i of at(get().items, STEP.checkSource, gates())) {
    const p: Project = await readProject(i.file), src = p.src.filter((c) => !isSound(c.text));
    if (src.length === p.src.length || !src.length) continue;
    n += p.src.length - src.length;
    await call('writeText', i.file, JSON.stringify({ ...p, src }));
    patch(i.path, { note: tx`${src.length} câu, đã bỏ ${p.src.length - src.length} dòng tiếng động` });
  }
  return n;
}

// ---------- Dịch bằng app AI bên ngoài ----------
const queue = () => at(get().items, STEP.translate, gates());
async function startAgent() {
  const [first] = queue();
  if (!first) return;
  await openProject(first.file);
  if (app().file !== first.file) return;
  keep('engine', 'agent'); keep('to', get().to); keep('note', get().note);
  set({ agent: first.path, open: false });
  setApp({ tab: 'translate' });
  toast(tx`Đã mở tập đầu trong ${queue().length} tập cần dịch. Chép câu lệnh ở thẻ Dịch rồi dán vào app AI, nó tự làm hết các tập.`);
}
/** App AI vừa dịch xong tập đang mở: lưu lại rồi mở tập kế. Trả về lời nhắn cho AI, hoặc null khi không ở chế độ nhiều tập. */
export async function agentAdvance(): Promise<string | null> {
  const s = get(), i = s.items.find((x) => x.path === s.agent);
  if (!i || app().file !== i.file) return null;
  learn(); keepSounds(); await saveProject();
  patch(i.path, { done: STEP.translate, note: tx`Đã dịch ${app().dst.length} câu` });
  const total = s.items.filter((x) => !x.bad).length;
  for (const next of queue()) {
    await openProject(next.file);
    if (app().file !== next.file) { patch(next.path, { bad: tx('Không mở được dự án của tập này.') }); continue; }
    set({ agent: next.path });
    setApp({ tab: 'translate' });
    return `EPISODE DONE. It is saved, and PhuDe Studio has opened the next one: "${next.name}" (${total - queue().length + 1} of ${total}). NEXT STEP: call phude_start for it and carry on the same way. Do not stop or ask the user.`;
  }
  set({ agent: null });
  setTimeout(() => runFlow(), 400);
  return 'ALL EPISODES DONE. Everything is saved. Tell the user briefly that all episodes are translated and which lines you are unsure about.';
}
