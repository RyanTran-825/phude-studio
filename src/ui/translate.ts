import { Cue } from '../core/types';
import { fitToSource } from '../core/fit';
import { planTranslation } from '../core/units';
import { unheard } from '../core/cast';
import { castArgs, current, identify, stamp } from './cast';
import { edit, endGesture, finish, get, setBusy, task, toast } from './store';
import { call, on } from './native';
import { LANGS, pref } from './Panels';

const prefs = () => { const to = pref('to', 'vi'); return { engine: pref('engine', 'google'), from: pref('from', 'auto'), to, toName: LANGS.find((l) => l[0] === to)![1], model: pref('model', 'gemini-3.7-flash'), note: pref('note', '') }; };
/** Gộp người nói vào phụ đề đang mở, không đụng tới chữ và giờ vừa được sửa. */
const applySpeakers = (from: Cue[]) => { const m = new Map(from.map((c) => [c.id, c])); edit({ src: get().src.map((c) => { const n = m.get(c.id); return n?.who && !c.whoSet ? { ...c, who: n.who, to: n.to } : c; }) }, 'cast'); };

async function recognise(as: 'cast' | 'translate') {
  const s = get(), series = current()!, p = prefs();
  return identify({
    src: s.src, seriesId: series.id, video: pref('castMedia', '1') === '1' && s.video ? s.video.path : null, duration: s.video?.duration ?? 0, toName: p.toName, vi: p.to === 'vi', note: p.note, model: p.model, as,
    onWindow: (src) => applySpeakers(src),
  });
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

export async function translateCues(targets: Cue[]) {
  const p = prefs(), gem = p.engine === 'gemini', plan = planTranslation(get().src, targets), { total } = plan, old = get().dst;
  const flush = () => {
    const s = get();
    const base = old.filter((d) => !d.srcIds.some((x) => plan.covered.has(x)));
    edit({ src: gem ? stamp(current(), s.src, plan.covered) : s.src, dst: [...base, ...fitToSource(s.src, plan.ready, s.fit)], style: { ...s.style, show: s.style.show === 'src' ? 'dst' : s.style.show } }, 'translate');
  };
  const off = on('translated', (at: number, t: string[]) => {
    plan.take(at, t); flush();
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
    extra = await call<string>('translate', { ...p, lines: plan.lines, ...(gem ? castArgs(current(), plan, get().src) : {}) });
    return true;
  });
  off(); endGesture();
  if (!ok) return;
  const { empty, covered } = plan;
  const text = (empty ? `Đã dịch ${covered.size}/${total} câu. Còn ${empty} câu chưa có kết quả, bấm "Dịch câu còn thiếu" để thử lại.` : `Đã dịch đủ ${total} câu gốc, ngắt lại theo ý và căn theo giờ gốc.`)
    + (added ? ` Có ${added} nhân vật mới trong bảng, nên xem lại xưng hô.` : '') + (extra ? ` ${extra}` : '');
  finish('translate', !empty, text); toast(text);
}
