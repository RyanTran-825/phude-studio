import { Cue } from '../core/types';
import { fitToSource } from '../core/fit';
import { planPolish, planTranslation, roughCues } from '../core/units';
import { sayOf, tasteOf, unheard, unitsOf } from '../core/cast';
import { newId } from '../core/types';
import { castArgs, current, identify, learn, stamp } from './cast';
import { edit, endGesture, finish, get, set, setBusy, task, toast } from './store';
import { call, Cancel, on } from './native';
import { LANGS, pref } from './Panels';

const prefs = () => { const to = pref('to', 'vi'); return { engine: pref('engine', 'google'), from: pref('from', 'auto'), to, toName: LANGS.find((l) => l[0] === to)![1], model: pref('model', 'gemini-3.7-flash'), note: pref('note', ''), ...styleOf() }; };
export const styleOf = () => ({ tone: pref('tone', 'natural'), accent: pref('accent', ''), polish: pref('polish', '1') === '1', onBusy: pref('whenBusy', 'smart'), resume: pref('resume', '1') === '1' });
/** Gộp người nói vào phụ đề đang mở, không đụng tới chữ và giờ vừa được sửa. */
const applySpeakers = (from: Cue[]) => { const m = new Map(from.map((c) => [c.id, c])); edit({ src: get().src.map((c) => { const n = m.get(c.id); return n?.who ? { ...c, ...(c.whoSet ? {} : { who: n.who, to: n.to }), joke: n.joke } : c; }) }, 'cast'); };

async function recognise(as: 'cast' | 'translate') {
  const s = get(), series = current()!, p = prefs();
  const r = await identify({
    src: s.src, seriesId: series.id, video: pref('castMedia', '1') === '1' && s.video ? s.video.path : null, duration: s.video?.duration ?? 0, toName: p.toName, vi: p.to === 'vi', note: p.note, model: p.model, onBusy: p.onBusy, resume: p.resume, as,
    onWindow: (src) => applySpeakers(src),
  });
  if (r.brief) set({ brief: r.brief, dirty: true });
  return r;
}
/** Chỉ nhận diện, chưa dịch. again: làm lại cả những câu AI đã đoán. */
export async function recogniseOnly(again: boolean) {
  if (again) edit({ src: get().src.map((c) => (c.whoSet ? c : { ...c, who: undefined, to: undefined })) }, 'cast');
  const r = await task('cast', 'Đang chuẩn bị', () => recognise('cast'));
  endGesture();
  if (!r) return;
  const n = get().src.length, k = get().src.filter((c) => c.who && c.who !== '?').length;
  const text = `Đã nhận ra người nói ở ${k}/${n} câu${r.added ? `, thêm ${r.added} nhân vật mới vào bảng` : ''}. Xem lại bảng trước khi dịch.`;
  finish('cast', true, text); toast(text);
}

/** Thẻ Dịch đã hiện kết quả ngay dưới nút thì khỏi báo thêm một lần nữa đè lên video. */
const say = (text: string) => { if (get().tab !== 'translate') toast(text); };

/** Gửi riêng những câu còn là bản nháp đi trau chuốt. Lỗi thì bản nháp vẫn còn nguyên. auto: chạy nối sau lượt dịch, lỗi thì im lặng. */
async function polishOnce(auto: boolean): Promise<'ok' | 'stop'> {
  const s0 = get(), { plan, drafts, keep, count } = planPolish(s0.src, s0.dst);
  if (!count) return 'ok';
  const text0 = new Map(s0.dst.map((d) => [d.id, d.text]));
  const off = on('translated', (at: number, t: string[]) => {
    plan.take(at, t);
    const s = get(), touched = new Set(s.dst.filter((d) => text0.has(d.id) && text0.get(d.id) !== d.text).flatMap((d) => d.srcIds));
    // Người dùng sửa câu nào trong lúc chờ thì giữ bản của họ
    const ready = plan.ready.filter((d) => !d.srcIds.some((id) => touched.has(id))), ids = new Set(ready.flatMap((d) => d.srcIds)), made = fitToSource(s.src, ready, s.fit);
    plan.ready.length = 0;
    if (!ids.size) return;
    edit({ src: stamp(current(), s.src, ids), dst: [...s.dst.filter((d) => !d.srcIds.some((id) => ids.has(id))), ...made] }, 'translate');
    made.forEach((d) => text0.set(d.id, d.text));
  });
  const run = async () => { await call('translate', { ...prefs(), engine: 'gemini', polish: true, lines: plan.lines, drafts, keep, quick: auto, taste: tasteOf(s0.src, s0.dst), brief: s0.brief, ...castArgs(current(), plan, s0.src) }); return true; };
  try {
    if (!auto) return (await task('translate', `Đang trau chuốt ${count} câu`, run)) ? 'ok' : 'stop';
    setBusy('translate', { label: `Đang trau chuốt bù ${count} câu`, p: null });
    try { await run(); } catch (e) { if (e instanceof Cancel) { finish('translate', false, 'Đã dừng. Bản dịch đã đủ, còn vài câu chưa trau chuốt.'); return 'stop'; } } finally { setBusy('translate', null); }
    return 'ok';
  } finally { off(); endGesture(); }
}
export async function polishRest() {
  const before = roughCues(get().src, get().dst).length;
  if ((await polishOnce(false)) === 'stop') return;
  const left = roughCues(get().src, get().dst).length, text = left ? `Đã trau chuốt ${before - left}/${before} câu. Bấm lại để làm nốt ${left} câu.` : `Đã trau chuốt xong ${before} câu.`;
  finish('translate', !left, text); say(text);
}

export async function translateCues(targets: Cue[]) {
  const p = prefs(), gem = p.engine === 'gemini', plan = planTranslation(get().src, targets), { total } = plan, old = get().dst;
  const flush = () => {
    const s = get();
    const base = old.filter((d) => !d.srcIds.some((x) => plan.covered.has(x)));
    edit({ src: gem ? stamp(current(), s.src, plan.covered) : s.src, dst: [...base, ...fitToSource(s.src, plan.ready, s.fit)], style: { ...s.style, show: s.style.show === 'src' ? 'dst' : s.style.show } }, 'translate');
  };
  const off = on('translated', (at: number, t: string[], rough?: boolean[]) => {
    plan.take(at, t, rough); flush();
    const n = plan.covered.size + plan.empty;
    if (get().busy.translate) setBusy('translate', { label: `Đang dịch, xong ${n}/${total} câu`, p: n / total });
  });
  let extra = '', added = 0;
  const ok = await task('translate', 'Đang gửi câu đầu tiên đi dịch', async () => {
    const ids = new Set(targets.map((c) => c.id));
    if (gem && current() && unheard(get().src).some((c) => ids.has(c.id))) {
      added = (await recognise('translate')).added;
      endGesture(); setBusy('translate', { label: 'Đang dịch', p: 0 });
    }
    if (gem) learn();
    extra = await call<string>('translate', { ...p, lines: plan.lines, ...(gem ? { taste: tasteOf(get().src, get().dst), brief: get().brief, ...castArgs(current(), plan, get().src) } : {}) });
    return true;
  });
  off(); endGesture();
  if (!ok) return;
  const { empty, covered } = plan;
  let owe = gem ? roughCues(get().src, get().dst).length : 0;
  // Còn câu nợ trau chuốt thì tự làm bù một lần, chỉ đúng những câu đó
  if (owe) { if ((await polishOnce(true)) === 'stop') return; owe = roughCues(get().src, get().dst).length; }
  const text = (empty ? `Đã dịch ${covered.size}/${total} câu. Còn ${empty} câu chưa có kết quả, bấm "Dịch câu còn thiếu" để thử lại.` : `Đã dịch đủ ${total} câu gốc, ngắt lại theo ý và căn theo giờ gốc.`)
    + (added ? ` Có ${added} nhân vật mới trong bảng, nên xem lại xưng hô.` : '') + (extra ? ` ${extra}` : '') + (owe ? ` Còn ${owe} câu mới là bản nháp, bấm "Trau chuốt" để làm nốt.` : '');
  finish('translate', !empty && !owe, text); say(text);
}

/** Xin AI vài cách nói khác cho câu dịch đang chọn. srcIds: các câu gốc của nó. */
export async function suggest(srcIds: string[]): Promise<string[]> {
  const s = get(), p = prefs(), sr = current(), units = unitsOf(s.src), byId = new Map(s.src.map((c) => [c.id, c]));
  const mine = srcIds.map((id) => byId.get(id)!).filter(Boolean), at = units.findIndex((u) => u.ids.includes(srcIds[0])), who = (id: string) => (sr ? sayOf(sr, byId.get(id)) : null);
  const line = (u: (typeof units)[number]) => { const d = s.dst.filter((x) => x.srcIds.some((id) => u.ids.includes(id))).map((x) => x.text).join(' '), w = who(u.ids[0]); return `${w ? `[${w.who}] ` : ''}${u.text}${d ? ` => ${d}` : ''}`; };
  const w = who(srcIds[0]), one = { cueOf: [mine[0]], secs: [(mine[mine.length - 1].end - mine[0].start) / 1000] } as unknown as Parameters<typeof castArgs>[1];
  return call<string[]>('rephrase', {
    ...p, engine: 'gemini', lines: [mine.map((c) => c.text).join(' ')], brief: s.brief, taste: tasteOf(s.src, s.dst), ...castArgs(sr, one, s.src), ...(w ? {} : { say: [null] }),
    now: s.dst.filter((d) => d.srcIds.some((x) => srcIds.includes(x))).map((d) => d.text).join(' '), before: units.slice(Math.max(0, at - 6), at).map(line), after: units.slice(at + 1, at + 5).map(line),
  });
}
/** Dùng câu được chọn: thay mọi mảnh của câu cũ, ngắt lại theo giờ câu gốc, và coi như người dùng tự sửa. */
export function useSuggestion(srcIds: string[], text: string) {
  const s = get(), mine = s.src.filter((c) => srcIds.includes(c.id));
  if (!mine.length) return;
  const made = fitToSource(s.src, [{ id: newId(), start: mine[0].start, end: mine[mine.length - 1].end, text, srcIds: mine.map((c) => c.id), mine: true }], s.fit);
  edit({ dst: [...s.dst.filter((d) => !d.srcIds.some((x) => srcIds.includes(x))), ...made] });
  set({ sel: { track: 'dst', id: made[0].id } });
}
