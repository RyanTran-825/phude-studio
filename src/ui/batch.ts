import { tr, tx } from '../core/i18n';
import { create } from 'zustand';
import { Cue, DstCue, emptyProject, Project, VideoInfo } from '../core/types';
import { cuesFromWords, Word } from '../core/words';
import { fitToSource } from '../core/fit';
import { parseSubtitles, toSrt } from '../core/srt';
import { planPolish, planTranslation, roughCues, untranslated } from '../core/units';
import { Found, looksVietnamese, pickInner } from '../core/folder';
import { findSeries, unheard } from '../core/cast';
import { castArgs, identify, seriesById, stamp, startSeries, useCast } from './cast';
import { finish, get as app } from './store';
import { call, Cancel, on } from './native';

export interface Row extends Found { on: boolean; state: 'wait' | 'run' | 'ok' | 'part' | 'bad'; note: string; unsure: number }
export interface BatchOptions {
  asr: { langName: string; engine: string; careful: boolean };
  tr: { engine: string; from: string; to: string; toName: string; model: string; note: string; tone?: string; accent?: string; polish?: boolean; onBusy?: string; resume?: boolean };
  lang3: string; series: 'auto' | 'none' | string; media: boolean; output: 'srt' | 'video'; gentle: boolean;
}
interface State { open: boolean; rows: Row[]; running: boolean; label: string; p: number | null; began: number; summary: string }
export const useBatch = create<State>(() => ({ open: false, rows: [], running: false, label: '', p: null, began: 0, summary: '' }));
const set = useBatch.setState, get = useBatch.getState;
export const patchRow = (path: string, p: Partial<Row>) => set((s) => ({ rows: s.rows.map((r) => (r.path === path ? { ...r, ...p } : r)) }));

let stopped = false, current = '';
const invoke = async <T>(job: string, name: string, ...a: unknown[]) => { if (stopped) throw new Cancel(tx('Đã dừng')); current = job; try { return await call<T>(name, ...a); } finally { current = ''; } };
export const stopBatch = () => { stopped = true; if (current) call('cancel', current); };
const say = (label: string, p: number | null = null) => set({ label, p });

/** Lấy phụ đề gốc, ưu tiên cách nhanh và chuẩn: file .srt cạnh video, phụ đề trong video, rồi mới nghe. */
async function source(r: Row, v: VideoInfo, o: BatchOptions): Promise<{ src: Cue[]; how: string }> {
  if (r.srt) {
    const text = await invoke<string>('', 'readText', r.srt), src = parseSubtitles(text);
    if (src.length && (o.asr.langName === 'Vietnamese' || !looksVietnamese(text))) return { src, how: tx('từ file .srt') };
  }
  const inner = pickInner(v.subs, o.asr.langName);
  if (inner) {
    say(tx('Lấy phụ đề trong video'));
    const src = parseSubtitles(await invoke<string>('', 'extractSub', v.path, inner.index));
    if (src.length > 3) return { src, how: tx('từ phụ đề trong video') };
  }
  if (!v.acodec) throw new Error(tx('Video không có tiếng và không có phụ đề.'));
  const parts: Word[][] = [];
  const off = on('heard', (i: number, w: Word[]) => { parts[i] = w; });
  let how = tx('nghe từ âm thanh');
  try { await invoke('asr', 'asr', { video: v.path, duration: v.duration, ...o.asr }); } catch (e: any) {
    // Lượt hai hỏng thì bản lượt một vẫn trọn tập
    if (e instanceof Cancel || !/^Lượt nghe kỹ/.test(e.raw ?? '') || !parts.length) throw e;
    how = tx('nghe một lượt vì lượt kỹ bị lỗi');
  } finally { off(); }
  const src = cuesFromWords(parts.flat(), app().fit);
  if (!src.length) throw new Error(tx('Không nghe thấy lời thoại nào.'));
  return { src, how };
}

async function one(r: Row, o: BatchOptions) {
  const stem = r.path.replace(/\.\w+$/, ''), file = stem + '.phude', s = app();
  // Có sẵn phụ đề dịch không phải do app làm: không ghi đè lên file của người dùng
  const srt = `${stem}.${o.tr.to}${r.done && !r.project ? '.moi' : ''}.srt`;
  say(tx('Đang mở video'));
  const v = await invoke<VideoInfo>('', 'openVideo', r.path).catch((e) => { throw e instanceof Cancel ? e : new Error(tx('Không đọc được video này. File có thể bị hỏng hoặc chép chưa xong.')); });
  let p: Project, how = tx('làm tiếp từ lần trước');
  if (r.project) {
    p = { ...emptyProject(), ...JSON.parse(await invoke<string>('', 'readText', file)) };
    if (!Array.isArray(p.src) || !Array.isArray(p.dst) || !p.src.length) throw new Error(tx('File dự án .phude cạnh video không có phụ đề gốc. Đổi tên hoặc xóa file đó rồi chạy lại.'));
  } else {
    const got = await source(r, v, o); how = got.how;
    p = { ...emptyProject(), videoPath: r.path, src: got.src, style: { ...s.style, show: 'dst' }, dub: s.dub, fit: s.fit };
    await call('writeText', file, JSON.stringify(p)); // giữ ngay, lỡ dừng thì lần sau khỏi nghe lại
    patchRow(r.path, { project: true });
  }
  const miss = untranslated(p.src, p.dst, o.tr.to);
  let extra = '', empty = 0, added = 0;
  if (o.tr.engine === 'gemini' && o.series !== 'none' && miss.length) {
    const sr = seriesById(p.series) ?? seriesById(o.series) ?? findSeries(useCast.getState().all, r.path) ?? startSeries(r.path);
    p.series = sr.id;
    if (unheard(p.src).length) {
      current = 'translate';
      try {
        if (stopped) throw new Cancel(tx('Đã dừng'));
        const got = await identify({ src: p.src, seriesId: sr.id, video: o.media ? r.path : null, duration: v.duration, toName: o.tr.toName, vi: o.tr.to === 'vi', note: o.tr.note, model: o.tr.model, onBusy: o.tr.onBusy, resume: o.tr.resume, as: 'translate', onWindow: (src) => { p.src = src; if (stopped) throw new Cancel(tx('Đã dừng')); } });
        added = got.added; p.brief = got.brief || p.brief;
      } finally { current = ''; await call('writeText', file, JSON.stringify(p)); }
    }
  }
  const sheet = () => (o.tr.engine === 'gemini' && o.series !== 'none' ? seriesById(p.series) : undefined);
  if (miss.length) {
    const plan = planTranslation(p.src, miss), old: DstCue[] = p.dst;
    say(tx`Đang dịch ${miss.length} câu`, 0);
    const off = on('translated', (at: number, t: string[], rough?: boolean[]) => { plan.take(at, t, rough); say(tx`Đang dịch, xong ${plan.covered.size}/${plan.total} câu`, plan.covered.size / plan.total); });
    try { extra = await invoke<string>('translate', 'translate', { ...o.tr, brief: p.brief, lines: plan.lines, ...castArgs(sheet(), plan, p.src) }); } finally {
      off(); empty = plan.empty;
      if (plan.ready.length) {
        p.src = stamp(sheet(), p.src, plan.covered);
        p.dst = [...old.filter((d) => !d.srcIds.some((x) => plan.covered.has(x))), ...fitToSource(p.src, plan.ready, p.fit)].sort((a, b) => a.start - b.start);
        await call('writeText', file, JSON.stringify(p));
      }
    }
  }
  // Câu nào mới là bản nháp (Gemini bận lúc trau chuốt, lần này hoặc lần trước) thì làm bù riêng
  const owe = o.tr.engine === 'gemini' ? roughCues(p.src, p.dst).length : 0;
  if (owe) {
    const { plan, drafts, keep } = planPolish(p.src, p.dst);
    say(tx`Đang trau chuốt bù ${owe} câu`, 0);
    const off = on('translated', (at: number, t: string[]) => plan.take(at, t));
    try { await invoke('translate', 'translate', { ...o.tr, polish: true, brief: p.brief, lines: plan.lines, drafts, keep, ...castArgs(sheet(), plan, p.src) }); } catch (e) { if (e instanceof Cancel) throw e; } finally {
      off();
      if (plan.ready.length) {
        p.src = stamp(sheet(), p.src, plan.covered);
        p.dst = [...p.dst.filter((d) => !d.srcIds.some((x) => plan.covered.has(x))), ...fitToSource(p.src, plan.ready, p.fit)].sort((a, b) => a.start - b.start);
        await call('writeText', file, JSON.stringify(p));
      }
    }
  }
  const left = roughCues(p.src, p.dst).length;
  if (miss.length || owe || !r.done) { await call('writeText', srt, '\uFEFF' + toSrt(p.dst, p.fit)); patchRow(r.path, { done: srt }); }
  if (o.output === 'video') {
    say(tx('Ghép phụ đề vào video'), 0);
    const id = await call<string>('exportBegin');
    try {
      await invoke('export', 'exportRun', id, { video: v, output: stem + '.phu-de.mkv', mode: 'soft', codec: 'h264', crf: 16, encoder: 'cpu', dub: null, subs: [{ srt: toSrt(p.dst, p.fit), lang: o.lang3, title: tx('Bản dịch') }] });
    } finally { call('exportEnd', id); }
  }
  const unsure = p.src.filter((c) => c.unsure).length;
  patchRow(r.path, { state: empty || left ? 'part' : 'ok', unsure, note: [tx`${p.src.length} câu, ${how}`, unsure ? tx`${unsure} câu nên nghe lại` : '', empty ? tx`${empty} câu chưa dịch được` : '', left ? tx`${left} câu chưa trau chuốt, chạy lại để làm nốt` : '', added ? tx`Thêm ${added} nhân vật vào bảng` : '', extra].filter(Boolean).join('. ') });
}

export async function runBatch(o: BatchOptions) {
  stopped = false;
  const list = get().rows.filter((r) => r.on && r.state !== 'ok').map((r) => r.path);
  set({ running: true, began: Date.now(), summary: '' });
  list.forEach((path) => patchRow(path, { state: 'wait', note: '' }));
  const off = on('progress', (job: string, label: string, p: number) => { if (['asr', 'translate', 'export'].includes(job)) say(tr(label), p); });
  try {
    await call('batchMode', o.gentle ? 'gentle' : 'full');
    // Tập lỗi (mạng, Gemini quá tải) được thử lại một lần sau khi xong các tập khác
    for (const round of [0, 1]) for (const path of list) {
      const r = get().rows.find((x) => x.path === path)!;
      if (stopped || (round ? r.state !== 'bad' : false)) continue;
      patchRow(path, { state: 'run', note: '' });
      try { await one(r, o); } catch (e: any) {
        if (e instanceof Cancel || stopped) { patchRow(path, { state: 'wait', note: tx('Đã dừng, lần sau làm tiếp.') }); break; }
        patchRow(path, { state: 'bad', note: e.message ?? String(e) });
      }
    }
  } catch (e: any) { set({ summary: e.message ?? String(e) }); } finally {
    off(); await call('batchMode', null).catch(() => {});
    const mine = get().rows.filter((r) => list.includes(r.path)), n = (k: Row['state'][]) => mine.filter((r) => k.includes(r.state)).length;
    const text = `${stopped ? tx('Đã dừng. ') : ''}Xong ${n(['ok', 'part'])}/${mine.length} video${n(['bad']) ? tx`, ${n(['bad'])} video bị lỗi` : ''}.`;
    set({ running: false, label: '', p: null, summary: text });
    finish('batch', !n(['bad']), text);
  }
}
