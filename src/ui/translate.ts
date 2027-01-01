import { tr, tx } from '../core/i18n';
import { Cue, DstCue } from '../core/types';
import { fitToSource } from '../core/fit';
import { planPolish, planTranslation, roughCues } from '../core/units';
import { sayOf, tasteOf, unheard, unitsOf } from '../core/cast';
import { newId } from '../core/types';
import { castArgs, current, identify, learn, stamp } from './cast';
import { edit, endGesture, finish, get, set, setBusy, task, toast } from './store';
import { useAgent } from './agent';
import { call, Cancel, on } from './native';
import { LANGS } from './Panels';
import { pref } from './prefs';
import { isSound, speech, withSounds } from '../core/sound';

export const prefs = () => { const to = pref('to', 'vi'); return { engine: pref('engine', 'google'), from: pref('from', 'auto'), to, toName: LANGS.find((l) => l[0] === to)![1], model: pref('model', 'gemini-3.7-flash'), note: pref('note', ''), ...styleOf() }; };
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
  const r = await task('cast', tx('Đang chuẩn bị'), () => recognise('cast'));
  endGesture();
  if (!r) return;
  const n = speech(get().src).length, k = get().src.filter((c) => c.who && c.who !== '?').length;
  const text = tx`Đã nhận ra người nói ở ${k}/${n} câu${r.added ? tx`, thêm ${r.added} nhân vật mới vào bảng` : ''}. Xem lại bảng trước khi dịch.`;
  finish('cast', true, text); toast(text);
}

/** Thẻ Dịch đã hiện kết quả ngay dưới nút thì khỏi báo thêm một lần nữa đè lên video. */
const say = (text: string) => { if (get().tab !== 'translate') toast(text); };

/** Đặt câu dịch mới vào đúng chỗ, chỉ động tới những câu vừa có kết quả. Câu người dùng sửa trong lúc chờ thì giữ bản của họ. */
export function placer(before: DstCue[], gem = true) {
  const sign = (d: DstCue) => `${d.text}|${d.locked ?? ''}|${d.manual ?? ''}`, known = new Map(before.map((d) => [d.id, sign(d)]));
  return (made: DstCue[]) => {
    const s = get(), touched = new Set(s.dst.filter((d) => (known.has(d.id) ? known.get(d.id) !== sign(d) : d.mine || d.locked || d.manual)).flatMap((d) => d.srcIds));
    const alive = new Set(s.src.map((c) => c.id)), ready = made.filter((d) => d.srcIds.some((id) => alive.has(id)) && !d.srcIds.some((id) => touched.has(id)));
    if (!ready.length) return;
    const ids = new Set(ready.flatMap((d) => d.srcIds)), cues = fitToSource(s.src, ready, s.fit), gone = new Set(s.dst.filter((d) => d.srcIds.some((id) => ids.has(id))).map((d) => d.id));
    cues.forEach((d) => known.set(d.id, sign(d)));
    edit({ src: gem ? stamp(current(), s.src, ids) : s.src, dst: [...s.dst.filter((d) => !gone.has(d.id)), ...cues], style: { ...s.style, show: s.style.show === 'src' ? 'dst' : s.style.show } }, 'translate');
    // Đang chọn một câu dịch vừa được thay thì chọn sang bản mới của nó
    const sel = s.sel;
    if (sel?.track === 'dst' && gone.has(sel.id)) { const src0 = s.dst.find((d) => d.id === sel.id)!.srcIds[0], to = cues.find((d) => d.srcIds.includes(src0)); if (to) set({ sel: { track: 'dst', id: to.id } }); }
  };
}

/** Gửi riêng những câu còn là bản nháp đi trau chuốt. Lỗi thì bản nháp vẫn còn nguyên. auto: chạy nối sau lượt dịch, lỗi thì im lặng. */
async function polishOnce(auto: boolean): Promise<'ok' | 'stop'> {
  const s0 = get(), { plan, drafts, keep, count } = planPolish(s0.src, s0.dst);
  if (!count) return 'ok';
  const put = placer(s0.dst), off = on('translated', (at: number, t: string[]) => put(plan.take(at, t)));
  const run = async () => { await call('translate', { ...prefs(), engine: 'gemini', polish: true, lines: plan.lines, drafts, keep, quick: auto, taste: tasteOf(s0.src, s0.dst), brief: s0.brief, ...castArgs(current(), plan, s0.src) }); return true; };
  try {
    if (!auto) return (await task('translate', tx`Đang trau chuốt ${count} câu`, run)) ? 'ok' : 'stop';
    setBusy('translate', { label: tx`Đang trau chuốt bù ${count} câu`, p: null });
    try { await run(); } catch (e) { if (e instanceof Cancel) { finish('translate', false, tx('Đã dừng. Bản dịch đã đủ, còn vài câu chưa trau chuốt.')); return 'stop'; } } finally { setBusy('translate', null); }
    return 'ok';
  } finally { off(); endGesture(); }
}
export async function polishRest() {
  const before = roughCues(get().src, get().dst).length;
  if ((await polishOnce(false)) === 'stop') return;
  const left = roughCues(get().src, get().dst).length, text = left ? tx`Đã trau chuốt ${before - left}/${before} câu. Bấm lại để làm nốt ${left} câu.` : tx`Đã trau chuốt xong ${before} câu.`;
  finish('translate', !left, text); say(text);
}

/** Người dùng chọn giữ dòng tiếng động thì chép nguyên sang bản dịch khi dịch xong. */
export function keepSounds() { const s = get(); if (pref('keepSound', '0') !== '1') return; const dst = withSounds(s.src, s.dst); if (dst !== s.dst) edit({ dst }, 'translate'); }

export async function translateCues(targets: Cue[]) {
  if (targets.length && targets.every((c) => isSound(c.text))) return toast(tx('Dòng này chỉ tả tiếng động nên app không dịch. Muốn có trong bản dịch thì thêm câu dịch rồi gõ tay.'));
  // Dịch bằng app AI bên ngoài: app không tự gọi được, chỉ ghi lại để AI lấy ở lần gọi sau
  if (pref('engine', 'google') === 'agent') {
    useAgent.setState((s) => ({ want: new Set([...s.want, ...targets.map((c) => c.id)]) }));
    return toast(tx`Đã ghi ${targets.length} câu vào danh sách cần dịch lại. Nhắn cho app AI: "dịch tiếp".`);
  }
  const p = prefs(), gem = p.engine === 'gemini', plan = planTranslation(get().src, targets), { total } = plan, put = placer(get().dst, gem);
  const off = on('translated', (at: number, t: string[], rough?: boolean[]) => {
    put(plan.take(at, t, rough));
    const n = plan.covered.size + plan.empty, soft = plan.ready.filter((d) => d.rough).reduce((k, d) => k + d.srcIds.length, 0);
    if (get().busy.translate) setBusy('translate', { label: soft ? tx`Đã dịch ${n}/${total} câu, đang trau chuốt` : tx`Đang dịch, xong ${n}/${total} câu`, p: (n - soft / 2) / total });
  });
  let extra = '', added = 0;
  const ok = await task('translate', tx('Đang gửi câu đầu tiên đi dịch'), async () => {
    const ids = new Set(targets.map((c) => c.id));
    if (gem && current() && unheard(get().src).some((c) => ids.has(c.id))) {
      added = (await recognise('translate')).added;
      endGesture(); setBusy('translate', { label: tx('Đang dịch'), p: 0 });
    }
    if (gem) learn();
    extra = await call<string>('translate', { ...p, lines: plan.lines, ...(gem ? { taste: tasteOf(get().src, get().dst), brief: get().brief, ...castArgs(current(), plan, get().src) } : {}) });
    return true;
  });
  off(); endGesture();
  if (!ok) return;
  keepSounds(); endGesture();
  const { empty, covered } = plan;
  let owe = gem ? roughCues(get().src, get().dst).length : 0;
  // Còn câu nợ trau chuốt thì tự làm bù một lần, chỉ đúng những câu đó
  if (owe) { if ((await polishOnce(true)) === 'stop') return; owe = roughCues(get().src, get().dst).length; }
  const text = (empty ? tx`Đã dịch ${covered.size}/${total} câu. Còn ${empty} câu chưa có kết quả, bấm "Dịch câu còn thiếu" để thử lại.` : tx`Đã dịch đủ ${total} câu gốc, ngắt lại theo ý và căn theo giờ gốc.`)
    + (added ? tx` Có ${added} nhân vật mới trong bảng, nên xem lại xưng hô.` : '') + (extra ? ` ${tr(extra)}` : '') + (owe ? tx` Còn ${owe} câu mới là bản nháp, bấm "Trau chuốt" để làm nốt.` : '');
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
