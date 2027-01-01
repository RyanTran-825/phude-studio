import { keep, pref } from './prefs';
import { speech } from '../core/sound';
import { AgentBox } from './AgentBox';
import { tr, tx } from '../core/i18n';
import { useEffect, useMemo, useRef, useState } from 'react';
import { clock, edit, endGesture, familyOf, findPart, finish, get, guard, openTranslation, patchCue, removeCue, set, setBusy, setDub, setStyle, shiftPart, task, toast, useApp } from './store';
import { DstCue, DubClip, FitOptions, newId, TextStyle, Track, defaultText } from '../core/types';
import { fitToSource, mergeNext, splitDst, sourceRange } from '../core/fit';
import { cps, fixOverlaps, linear, shift, twoPoint } from '../core/timing';
import { guessSync, SyncGuess } from '../core/sync';
import { clipKey, dubUnits } from '../core/dub';
import { formatTime, toSrt } from '../core/srt';
import { call, on } from './native';
import { Check, Color, Fold, Group, Icon, Seg, Slider, TimeInput } from './bits';
import { useSlots } from './Player';
import { AsrGroup } from './Asr';
import { startSeries, useCast, useSeries, useThis } from './cast';
import { Face, openCast, SpeakerRow } from './CastDialog';
import { polishRest, recogniseOnly, suggest, translateCues, useSuggestion } from './translate';
import { staleCues, unheard, unitsOf, windowsOf } from '../core/cast';
import { chunkEnds } from '../core/chunk';
import { planPolish, planTranslation, roughCues, untranslated } from '../core/units';
import { JobCard } from './Jobs';

/* ---------------- Câu ---------------- */
function SplitBar({ parts, range }: { parts: DstCue[]; range: [number, number] }) {
  const ref = useRef<HTMLDivElement>(null);
  const a = Math.min(range[0], parts[0].start), b = Math.max(range[1], parts[parts.length - 1].end), span = b - a;
  const pct = (t: number) => `${((t - a) / span) * 100}%`;
  const grab = (i: number) => (e: React.PointerEvent) => {
    const el = e.currentTarget as HTMLElement, r = ref.current!.getBoundingClientRect();
    el.setPointerCapture(e.pointerId);
    const mv = (m: PointerEvent) => {
      const l = parts[i], n = parts[i + 1];
      const t = Math.round(Math.max(l.start + 100, Math.min(n.end - 100, a + ((m.clientX - r.left) / r.width) * span)));
      edit({ dst: get().dst.map((c) => (c.id === l.id ? { ...c, end: t, locked: true } : c.id === n.id ? { ...c, start: t, locked: true } : c)) }, 'bar' + l.id);
    };
    const up = () => { el.removeEventListener('pointermove', mv); el.removeEventListener('pointerup', up); endGesture(); };
    el.addEventListener('pointermove', mv); el.addEventListener('pointerup', up);
  };
  return (
    <div className="splitbar" ref={ref}>
      <div className="sb-src" style={{ left: pct(range[0]), width: `${((range[1] - range[0]) / span) * 100}%` }}>{tx`Câu gốc ${((range[1] - range[0]) / 1000).toFixed(1)} giây`}</div>
      {parts.map((p, i) => <div key={p.id} className="sb-dst" style={{ left: pct(p.start), width: `${((p.end - p.start) / span) * 100}%` }}>{i + 1}</div>)}
      {parts.slice(0, -1).map((p, i) => <i key={p.id} className="sb-grip" title={tx('Kéo để chia lại thời gian')} style={{ left: pct((p.end + parts[i + 1].start) / 2) }} onPointerDown={grab(i)} />)}
    </div>
  );
}

const brief = (ms: number) => formatTime(ms, '.').replace(/^00:/, '').slice(0, -2);
function CueEditor({ c, track, index }: { c: DstCue; track: Track; index?: number }) {
  const area = useRef<HTMLTextAreaElement>(null);
  const sel = useApp((s) => s.sel?.id === c.id), maxCps = useApp((s) => s.fit.maxCps);
  const speed = Math.round(cps(c)), fast = speed > maxCps * 1.15;
  const pick = () => { if (get().sel?.id !== c.id) set({ sel: { track, id: c.id } }); };
  return (
    <div className={`editor ${track}${sel ? ' sel' : ''}`} onFocus={pick}>
      <div className="editor-head">
        <b>{track === 'src' ? tx('Câu gốc') : tx`Câu dịch${index ? ' ' + index : ''}`}</b>
        {track === 'dst' && <span className={fast ? 'warn' : 'muted'}>{tx`${speed} ký tự/giây`}</span>}
        <span className="grow" />
        {track === 'dst' && c.locked && <button className="link" title={tx('Câu này đã chỉnh giờ tay nên lệnh căn tự động bỏ qua')} onClick={() => patchCue('dst', c.id, { locked: false })}><Icon n="lock" />{tx('Mở khóa giờ')}</button>}
        <button className="icon" title={tx('Xóa câu')} onClick={() => removeCue(track, c.id)}><Icon n="x" /></button>
      </div>
      <textarea ref={area} rows={2} value={c.text} spellCheck={false} onChange={(e) => patchCue(track, c.id, { text: e.target.value }, 'text' + c.id)}
        onKeyDown={(e) => { if (track === 'dst' && e.ctrlKey && e.key === 'Enter') { e.preventDefault(); edit({ dst: splitDst(get().dst, c.id, area.current!.selectionStart) }); } }} />
      {track === 'src' && <SpeakerRow id={c.id} />}
      {c.unsure && <p className="unsure">{tx('Nghe chưa rõ:')}{' '}<b>{c.unsure.join(', ')}</b> <button className="link" onClick={() => edit({ src: get().src.map((x) => (x.id === c.id ? { ...x, unsure: undefined } : x)) })}>{tx('Đã đúng')}</button></p>}
      <div className="editor-row">
        <button title={tx('Nghe riêng câu này')} onClick={() => clock.playRange(c.start, c.end)}>{tx('Phát câu')}</button>
        {track === 'dst' && <button title={tx('Ctrl + Enter. Đặt con trỏ trong câu tại chỗ muốn ngắt')} onMouseDown={(e) => e.preventDefault()} onClick={() => {
          const el = area.current!;
          edit({ dst: splitDst(get().dst, c.id, document.activeElement === el ? el.selectionStart : undefined) });
        }}>{tx('Ngắt câu')}</button>}
        <button onClick={() => (track === 'dst' ? edit({ dst: mergeNext(get().dst, c.id) }) : mergeSource(c.id))}>{tx('Gộp với câu sau')}</button>
      </div>
      <Fold id="gio" title={tx('Giờ')} note={tx`${brief(c.start)} đến ${brief(c.end)}`}>
        <div className="editor-row">
          <TimeInput label={tx('Bắt đầu')} value={c.start} onChange={(v) => v < c.end && patchCue(track, c.id, { start: v }, 'ts' + c.id)} />
          <button title={tx('Đặt giờ bắt đầu tại vị trí đang phát (phím [)')} onClick={() => clock.t < c.end - 50 && patchCue(track, c.id, { start: Math.round(clock.t) })}>{tx('Bắt đầu tại đây')}</button>
        </div>
        <div className="editor-row">
          <TimeInput label={tx('Kết thúc')} value={c.end} onChange={(v) => v > c.start && patchCue(track, c.id, { end: v }, 'te' + c.id)} />
          <button title={tx('Đặt giờ kết thúc tại vị trí đang phát (phím ])')} onClick={() => clock.t > c.start + 50 && patchCue(track, c.id, { end: Math.round(clock.t) })}>{tx('Kết thúc tại đây')}</button>
        </div>
      </Fold>
    </div>
  );
}
function mergeSource(id: string) {
  const s = get(), i = s.src.findIndex((c) => c.id === id), next = s.src[i + 1];
  if (!next) return;
  edit({ src: mergeNext(s.src, id), dst: s.dst.map((d) => (d.srcIds.includes(next.id) ? { ...d, srcIds: [...new Set(d.srcIds.map((x) => (x === next.id ? id : x)))] } : d)) });
}

/** Câu dịch chưa ưng: xin AI vài cách nói khác, bấm để dùng. */
function Suggest({ srcIds }: { srcIds: string[] }) {
  const [list, setList] = useState<string[]>([]), [wait, setWait] = useState(false), key = srcIds.join(), now = useRef(key);
  now.current = key;
  useEffect(() => setList([]), [key]);
  const ask = () => guard(async () => { setWait(true); try { const r = await suggest(srcIds); if (now.current === key) setList(r); } finally { setWait(false); } });
  return (
    <div className="suggest pad">
      <button disabled={wait} onClick={ask}>{wait ? tx('AI đang nghĩ') : list.length ? tx('Gợi ý thêm') : tx('Gợi ý cách nói khác')}</button>
      {list.map((t) => <button key={t} className="idea" onClick={() => useSuggestion(srcIds, t)}>{t}</button>)}
    </div>
  );
}

export function CuePanel() {
  const src = useApp((s) => s.src), dst = useApp((s) => s.dst), sel = useApp((s) => s.sel), dub = useApp((s) => s.dub);
  const fam = useMemo(() => familyOf({ src, dst, sel }), [src, dst, sel]);
  const add = (track: Track, srcId?: string) => {
    const base = srcId ? fam.src[0] : null, start = base?.start ?? Math.round(clock.t), end = base?.end ?? start + 2000, id = newId();
    if (track === 'src') edit({ src: [...get().src, { id, start, end, text: '' }] });
    else edit({ dst: [...get().dst, { id, start, end, text: '', srcIds: srcId ? [srcId] : [] }] });
    set({ sel: { track, id } });
  };
  if (!fam.src.length && !fam.dst.length)
    return <div className="panel-empty"><p>{tx('Chọn một câu trong danh sách hoặc trên timeline để sửa.')}</p><button onClick={() => add('src')}>{tx('Thêm câu gốc tại vị trí phát')}</button></div>;
  const range = sourceRange(fam.src.map((c) => c.id), new Map(src.map((c) => [c.id, c])));
  return (
    <>
      {fam.src.map((c) => <CueEditor key={c.id} c={{ ...c, srcIds: [] }} track="src" />)}
      {range && fam.dst.length > 0 && <SplitBar parts={fam.dst} range={range} />}
      {fam.dst.map((c, i) => <CueEditor key={c.id} c={c} track="dst" index={fam.dst.length > 1 ? i + 1 : undefined} />)}
      {fam.src.length > 0 && fam.dst.length > 0 && pref('engine', 'google') === 'gemini' && <Suggest srcIds={fam.src.map((c) => c.id)} />}
      <div className="editor-row pad">
        {fam.src.length > 0 && fam.dst.length === 0 && <button onClick={() => add('dst', fam.src[0].id)}>{tx('Thêm câu dịch')}</button>}
        {range && fam.dst.length > 0 && <button title={tx('Bỏ khóa và chia lại giờ các phần này theo câu gốc')} onClick={() => {
          const s = get(), ids = new Set(fam.dst.map((d) => d.id));
          const re = fitToSource(s.src, fam.dst.map((d) => ({ ...d, locked: false })), s.fit, false);
          edit({ dst: [...s.dst.filter((d) => !ids.has(d.id)), ...re] });
        }}>{tx('Căn lại theo câu gốc')}</button>}
        <button onClick={() => add('src')}>{tx('Thêm câu gốc tại vị trí phát')}</button>
      </div>
      {fam.dst.length > 0 && dub.enabled && (
        <label className="field pad">{tx('Giọng đọc riêng cho câu này')}<VoiceSelect value={fam.dst[0].voice ?? ''} allowDefault onChange={(voice) => { const ids = new Set(fam.dst.map((d) => d.id)); edit({ dst: get().dst.map((d) => (ids.has(d.id) ? { ...d, voice: voice || undefined } : d)) }); }} />
        </label>
      )}
    </>
  );
}

/* ---------------- Căn giờ ---------------- */
type Scope = 'all' | 'after' | 'one';
const both = (f: <T extends DstCue>(l: T[]) => T[]) => { const s = get(); edit({ src: f(s.src as DstCue[]), dst: f(s.dst) }); };
const selected = () => { const s = get(); return s.sel && (s.sel.track === 'src' ? s.src : s.dst).find((c) => c.id === s.sel!.id); };

const HOW = { keep: tx('Giữ theo giờ trong file'), sound: tx('Đã khớp theo tiếng nói'), guess: tx('Chưa chắc, nên kiểm tra'), user: tx('Bạn đã chỉnh') };
function PartsGroup() {
  const parts = useApp((s) => s.parts), src = useApp((s) => s.src);
  if (parts.length < 2) return null;
  return (
    <Group title={tx`Phụ đề gồm ${parts.length} phần`} hint={tx('Dời một phần thì bản dịch của phần đó đi theo, các phần khác đứng yên.')}>
      {parts.map((p, i) => {
        const first = src.find((c) => (c.part ?? 0) === i);
        if (!first) return null;
        return (
          <div className="part" key={i}>
            <p><b>{tx`Phần ${i + 1}`}</b> <span className="muted">{p.name}</span></p>
            <p className={p.how === 'guess' ? 'warn' : 'muted'}>{HOW[p.how]}</p>
            <button className="late" title={tx('Nghe từ câu này')} onClick={() => { set({ sel: { track: 'src', id: first.id } }); clock.playRange(Math.max(0, first.start - 1000), first.end + 1500); }}>{tx`Nghe câu đầu: ${first.text.replace(/\n/g, ' ')}`}</button>
            <div className="editor-row"><TimeInput label={tx`Câu đầu của phần ${i + 1}`} value={first.start} onChange={(v) => shiftPart(i, v - first.start)} />
              <button onClick={() => shiftPart(i, Math.round(clock.t) - first.start)}>{tx('Câu đầu ở vị trí phát')}</button><button onClick={() => findPart(i)}>{tx('Tự dò lại')}</button></div>
          </div>
        );
      })}
    </Group>
  );
}

export function TimingPanel() {
  const [scope, setScope] = useState<Scope>('all');
  const [amount, setAmount] = useState('0,5');
  const [marks, setMarks] = useState<{ id: string; was: number; now: number; text: string }[]>([]);
  const [guess, setGuess] = useState<SyncGuess | null>(null);
  const [fps, setFps] = useState<[number, number]>([25, 23.976]);
  const energy = useApp((s) => s.energy), sel = useApp((s) => s.sel), src = useApp((s) => s.src), dst = useApp((s) => s.dst);
  useEffect(() => setGuess(null), [src, dst]);
  const cur = selected();

  const move = (ms: number) => {
    if (!ms) return;
    if (scope === 'all') return both((l) => shift(l, ms));
    const c = selected();
    if (!c) return toast(tx('Chọn một câu trước đã.'), 'error');
    if (scope === 'after') return both((l) => shift(l, ms, (x) => x.start >= c.start - 1));
    const f = familyOf(get()), ids = new Set([...f.src, ...f.dst].map((x) => x.id));
    both((l) => shift(l, ms, (x) => ids.has(x.id)));
  };
  const typed = () => Math.round(parseFloat(amount.replace(',', '.')) * 1000) || 0;
  const mark = () => { const c = selected(); if (!c) return toast(tx('Chọn câu phụ đề ứng với lời thoại đang nghe.'), 'error'); setMarks((m) => [...m.filter((x) => x.id !== c.id), { id: c.id, was: c.start, now: Math.round(clock.t), text: c.text }].slice(-2)); };
  const applyMarks = () => guard(async () => {
    const [a, b] = [...marks].sort((x, y) => x.was - y.was);
    const { scale, offset } = twoPoint(a.was, a.now, b.was, b.now);
    both((l) => linear(l, scale, offset)); setMarks([]); toast(tx('Đã kéo giãn phụ đề theo hai mốc.'));
  });

  return (
    <>
      <PartsGroup />
      <Group title={tx('Tự căn theo tiếng nói')} hint={tx('So nhịp lời thoại trong video với nhịp phụ đề để tìm độ lệch.')}>
        <button className="primary" disabled={!energy || (!src.length && !dst.length)} onClick={() => guard(async () => setGuess(guessSync(energy!, src.length ? src : dst, 20)))}>{tx('Tìm độ lệch')}</button>
        {!energy && <p className="hint">{tx('Cần mở video có tiếng và chờ đọc xong âm thanh.')}</p>}
        {guess && <div className="result">
          <p>{tx('Dời')}{' '}<b>{tx`${guess.offset > 0 ? '+' : ''}${(guess.offset / 1000).toFixed(2)} giây`}</b>{guess.scale !== 1 && <>{' '}{tx('và co giãn')}{' '}<b>{(guess.scale * 100).toFixed(2)}%</b></>}</p>
          <p className={guess.confidence < 0.4 ? 'warn' : 'muted'}>{guess.confidence > 0.7 ? tx('Kết quả đáng tin.') : guess.confidence >= 0.4 ? tx('Khá chắc, nên nghe thử vài chỗ.') : tx('Không chắc: phim nhiều nhạc nền hoặc phụ đề không khớp video. Nên dùng cách hai mốc.')}</p>
          <button onClick={() => { const g = guess; both((l) => linear(l, g.scale, g.offset)); toast(tx('Đã căn. Nghe thử, chưa đúng thì bấm hoàn tác.')); }}>{tx('Áp dụng')}</button>
        </div>}
      </Group>
      <Group title={tx('Dời thời gian')}>
        <Seg<Scope> label={tx('Phạm vi')} value={scope} onChange={setScope} options={[['all', tx('Tất cả')], ['after', tx('Từ câu chọn về sau')], ['one', tx('Câu chọn')]]} />
        <div className="editor-row">
          {[-1000, -100, 100, 1000].map((m) => <button key={m} onClick={() => move(m)}>{tx`${m > 0 ? '+' : '−'}${Math.abs(m) / 1000} giây`}</button>)}
        </div>
        <div className="editor-row">
          <input className="short" aria-label={tx('Số giây')} value={amount} onChange={(e) => setAmount(e.target.value)} />{' '}{tx('giây')}<button onClick={() => move(-typed())}>{tx('Hiện sớm hơn')}</button><button onClick={() => move(typed())}>{tx('Hiện muộn hơn')}</button>
        </div>
        <button disabled={!cur} onClick={() => cur && move(Math.round(clock.t) - cur.start)}>{tx('Đưa câu đang chọn về vị trí phát')}</button>
      </Group>
      <Group fold="hai-moc" title={tx('Kéo giãn theo hai mốc')} hint={tx('Dùng khi đầu phim khớp mà cuối phim lệch dần. Dừng video đúng lúc nhân vật bắt đầu nói, chọn câu tương ứng, rồi đánh dấu. Làm một lần ở đầu phim và một lần ở cuối phim.')}>
        {marks.map((m) => <p key={m.id} className="mark"><span>{m.text}</span><small>{tx`${formatTime(m.was, '.')} thành ${formatTime(m.now, '.')}`}</small></p>)}
        <div className="editor-row"><button disabled={!sel} onClick={mark}>{tx`Đánh dấu mốc ${marks.length === 1 ? tx('thứ hai') : marks.length ? tx('lại') : tx('thứ nhất')}`}</button>
          <button className="primary" disabled={marks.length < 2} onClick={applyMarks}>{tx('Kéo giãn')}</button></div>
      </Group>
      <Group fold="fps" title={tx('Đổi tốc độ khung hình')} hint={tx('Khi phụ đề làm cho bản video có fps khác.')}>
        <div className="editor-row">{tx('Từ')}{[0, 1].map((k) => <span key={k}>{k === 1 && <>{tx('sang')}{' '}</>}<select aria-label={k ? 'fps video' : tx('fps phụ đề')} value={fps[k]} onChange={(e) => setFps(k ? [fps[0], +e.target.value] : [+e.target.value, fps[1]])}>{[23.976, 24, 25, 29.97, 30].map((f) => <option key={f}>{f}</option>)}</select></span>)}
          <button onClick={() => both((l) => linear(l, fps[0] / fps[1], 0))}>{tx('Đổi')}</button></div>
      </Group>
      <Group fold="de" title={tx('Câu đè lên nhau')}>
        <button onClick={() => { const s = get(), a = fixOverlaps(s.src), b = fixOverlaps(s.dst); if (a.fixed + b.fixed) edit({ src: a.cues, dst: b.cues }); toast(a.fixed + b.fixed ? tx`Đã gỡ ${a.fixed + b.fixed} chỗ đè nhau.` : tx('Không có câu nào đè nhau.')); }}>{tx('Gỡ các chỗ đè nhau')}</button>
      </Group>
    </>
  );
}

/* ---------------- Dịch ---------------- */
/** Đổi quy tắc ngắt thì áp dụng ngay cho bản dịch đang có. */
const refit = (p: Partial<FitOptions>) => { const s = get(), fit = { ...s.fit, ...p }; edit({ fit, dst: s.src.length ? fitToSource(s.src, s.dst, fit) : s.dst }, 'fit'); };

export const LANGS: [string, string, string][] = [['vi', 'Tiếng Việt', 'vie'], ['en', 'Tiếng Anh', 'eng'], ['zh-CN', 'Tiếng Trung', 'chi'], ['ja', 'Tiếng Nhật', 'jpn'], ['ko', 'Tiếng Hàn', 'kor'], ['th', 'Tiếng Thái', 'tha'], ['fr', 'Tiếng Pháp', 'fre'], ['de', 'Tiếng Đức', 'ger'], ['es', 'Tiếng Tây Ban Nha', 'spa'], ['ru', 'Tiếng Nga', 'rus'], ['id', 'Tiếng Indonesia', 'ind']];
const usePref = (k: string, d: string) => { const [v, s] = useState(() => pref(k, d)); return [v, (x: string) => { s(x); keep(k, x); }] as const; };

/** Chọn bảng nhân vật của phim, ngay trong thẻ Dịch. */
function CastBox({ agent, hasKey }: { agent: boolean; hasKey: boolean }) {
  const s = useSeries(), all = useCast((x) => x.all), src = useApp((x) => x.src), dst = useApp((x) => x.dst), video = useApp((x) => x.video), busy = useApp((x) => x.busy.cast || x.busy.translate);
  const [media, setMedia] = usePref('castMedia', '1');
  const stale = useMemo(() => (s ? staleCues(s, src, dst) : []), [s, src, dst]), talk = speech(src), said = talk.length, known = talk.filter((c) => c.who).length, fresh = s?.rels.filter((r) => r.auto).length ?? 0;
  return (
    <Fold id="nhan-vat" title={tx('Nhân vật và xưng hô')} note={s ? s.name : tx('Chưa dùng bảng')} open={!s} className="castbox">
      <label className="field">{tx('Bảng của phim')}<select value={s?.id ?? ''} onChange={(e) => (e.target.value === '+' ? useThis(startSeries(get().videoPath).id) : useThis(e.target.value || null))}>
        <option value="">{tx('Không dùng, để AI tự đoán')}</option>{all.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}<option value="+">{tx('Tạo bảng mới cho phim này')}</option></select></label>
      {!s && <p className="hint">{tx('Dùng bảng thì xưng hô giữ nguyên suốt các tập, và AI biết từng câu do ai nói với ai.')}</p>}
      {s && <>
        {s.chars.length > 0 && <div className="faces">{s.chars.slice(0, 12).map((c) => <button key={c.id} title={c.name} onClick={() => openCast(c.id)}><Face c={c} /></button>)}{s.chars.length > 12 && <span className="muted">+{s.chars.length - 12}</span>}</div>}
        {agent ? <p className="hint">{tx('App AI đọc bảng này trước khi dịch và tự ghi thêm nhân vật, xưng hô, từ riêng nó tìm ra.')}</p> : <><Check label={tx('Cho AI xem hình và nghe tiếng để biết ai đang nói')} value={media === '1'} onChange={(v) => setMedia(v ? '1' : '0')} />
        <p className="hint">{media === '1' ? tx('App gửi bản video thu nhỏ kèm tiếng, ảnh và mẫu giọng nhân vật tới Gemini bằng key của bạn. Tốn thêm hạn mức, nhận diện đúng hơn nhiều.') : tx('Chỉ gửi lời thoại. AI đoán người nói theo nội dung nên hay nhầm hơn.')}{media === '1' && !video ? tx(' Chưa mở video nên lần này chỉ gửi lời thoại.') : ''}</p></>}
        <div className="editor-row"><button onClick={() => openCast()}>{tx('Mở bảng')}</button>
          {(!agent || hasKey) && <button disabled={!src.length || !!busy} onClick={() => recogniseOnly(known === said)}>{known && known === said ? tx('Nhận diện lại') : agent ? tx('Nhờ Gemini nhận diện trước') : tx('Nhận diện nhân vật')}</button>}</div>
        {agent && hasKey && known < said && <p className="hint">{tx('Gemini xem hình và nghe tiếng nên biết ai đang nói chắc hơn. Tốn ít lượt, rồi app AI của bạn dịch theo đó.')}</p>}
        {fresh > 0 && <p className="warn">{tx('Có xưng hô do AI thêm, bạn chưa xem lại.')}{' '}<button className="link" onClick={() => openCast()}>{tx('Xem')}</button></p>}
        {stale.length > 0 && <button disabled={!!busy} onClick={() => translateCues(stale)}>{tx`Dịch lại ${stale.length} câu dùng xưng hô cũ`}</button>}
        <JobCard job="cast" start={tx('Đang chuẩn bị')} />
      </>}
    </Fold>
  );
}

export function TranslatePanel() {
  const [engine, setEngine] = usePref('engine', 'google'), [from, setFrom] = usePref('from', 'auto'), [to, setTo] = usePref('to', 'vi');
  const [model, setModel] = usePref('model', 'gemini-3.7-flash'), [note, setNote] = usePref('note', '');
  const [tone, setTone] = usePref('tone', 'natural'), [accent, setAccent] = usePref('accent', ''), [polish, setPolish] = usePref('polish', '1'), [onBusy, setOnBusy] = usePref('whenBusy', 'smart'), [resume, setResume] = usePref('resume', '1'), series = useSeries();
  const [hasKey, setHasKey] = useState(false), [key, setKey] = useState('');
  const src = useApp((s) => s.src), dst = useApp((s) => s.dst), fit = useApp((s) => s.fit), busy = useApp((s) => s.busy.translate);
  useEffect(() => { call('hasKey').then(setHasKey); }, []);
  /** Số câu có lời nói; dòng chỉ tả tiếng động không dịch nên không tính */
  const said = useMemo(() => speech(src).length, [src]), quiet = src.length - said, [sounds, setSounds] = usePref('keepSound', '0');
  const missing = useMemo(() => untranslated(src, dst, from === to ? '' : to), [src, dst, from, to]);

  /** Số lượt gọi Gemini dự kiến cho cả tập, chưa kể lượt hỏi lại câu sót */
  const turns = useMemo(() => {
    if (engine !== 'gemini' || !src.length) return null;
    const plan = planTranslation(src, src), todo = new Set(unheard(src).map((c) => c.id));
    return { tr: chunkEnds(plan.lines.length, plan.gaps).length * (polish === '1' ? 2 : 1), who: series ? windowsOf(unitsOf(src).filter((u) => u.ids.some((id) => todo.has(id)))).length : 0 };
  }, [engine, src, polish, series]);

  /** Những câu còn nợ lượt trau chuốt, và số lượt để làm nốt */
  const owe = useMemo(() => { if (engine !== 'gemini' || !roughCues(src, dst).length) return null; const p = planPolish(src, dst); return { n: p.count, turns: chunkEnds(p.plan.lines.length, p.plan.gaps).length }; }, [engine, src, dst]);
  const run = translateCues;
  const again = () => {
    if (!dst.length || missing.length === said) return run(src);
    const own = new Set(dst.filter((d) => d.mine).flatMap((d) => d.srcIds)), n = own.size;
    set({ ask: { title: tx('Dịch lại toàn bộ?'), body: tx`Bản dịch hiện tại sẽ bị thay. Có thể hoàn tác.${n ? tx` Bạn đã tự sửa ${n} câu.` : ''}`, options: n
      ? [{ label: tx('Thay cả câu đã sửa'), run: () => run(src) }, { label: tx('Dịch lại, giữ câu đã sửa'), primary: true, run: () => run(src.filter((c) => !own.has(c.id))) }] : [{ label: tx('Dịch lại'), primary: true, run: () => run(src) }] } });
  };
  const region = to === 'vi' && <label className="field">{tx('Giọng vùng miền')}<select value={accent} onChange={(e) => setAccent(e.target.value)}><option value="">{tx('Trung tính')}</option><option value="bac">{tx('Miền Bắc')}</option><option value="nam">{tx('Miền Nam')}</option></select></label>;
  const wish = <label className="field">{tx('Dặn thêm cho AI')}<textarea rows={3} placeholder={tx('Ví dụ: phim cổ trang; giữ nguyên tên món ăn')} value={note} onChange={(e) => setNote(e.target.value)} /></label>;
  return (
    <>
      <AsrGroup />
      <Group title={tx('Dịch')}>
        <Seg label={tx('Dịch bằng')} value={engine} onChange={setEngine} options={[['google', tx('Google Dịch')], ['gemini', 'Gemini AI'], ['agent', tx('App AI của bạn')]]} />
        <div className="two">
          <label className="field">{tx('Từ')}<select value={from} onChange={(e) => setFrom(e.target.value)}><option value="auto">{tx('Tự nhận biết')}</option>{LANGS.map((l) => <option key={l[0]} value={l[0]}>{tr(l[1])}</option>)}</select></label>
          <label className="field">{tx('Sang')}<select value={to} onChange={(e) => setTo(e.target.value)}>{LANGS.map((l) => <option key={l[0]} value={l[0]}>{tr(l[1])}</option>)}</select></label>
        </div>
        {engine === 'google' ? <p className="hint">{tx('Miễn phí, không cần key. Dịch từng câu nên xưng hô có thể chưa đều.')}</p> : <>
          {engine === 'gemini' && !hasKey && <><div className="editor-row"><input type="password" aria-label={tx('API key Gemini')} placeholder={tx('Dán API key')} value={key} onChange={(e) => setKey(e.target.value)} /><button disabled={!key.trim()} onClick={() => guard(async () => { await call('setKey', key.trim()); setKey(''); setHasKey(true); })}>{tx('Lưu key')}</button></div>
            <p className="hint">{tx('Lấy key miễn phí tại aistudio.google.com. Key được mã hóa và chỉ lưu trên máy này.')}</p></>}
          <Seg label={tx('Văn phong')} value={tone} onChange={setTone} options={[['close', tx('Sát nghĩa')], ['natural', tx('Tự nhiên')], ['fun', tx('Hài, lầy')]]} />
        </>}
        {engine === 'agent' ? <AgentBox missing={missing.length} rough={polish === '1' ? roughCues(src, dst).length : 0} /> : <div className="editor-row">
          <button className="primary big" disabled={!src.length || !!busy} onClick={() => again()}>{tx`Dịch ${said || ''} câu`}</button>
          {missing.length > 0 && missing.length < said && <button disabled={!!busy} onClick={() => run(missing)}>{tx`Dịch câu còn thiếu (${missing.length})`}</button>}
          {owe && <button disabled={!!busy} title={tx`Chỉ gửi những câu mới là bản nháp, tốn khoảng ${owe.turns} lượt`} onClick={polishRest}>{tx`Trau chuốt ${owe.n} câu còn nợ`}</button>}
        </div>}
        {quiet > 0 && <><p className="hint">{tx`Có ${quiet} dòng chỉ tả tiếng động như [pops]. App không gửi cho AI nên đỡ tốn lượt.`}</p><Check label={tx('Giữ nguyên các dòng đó trong bản dịch')} value={sounds === '1'} onChange={(v) => setSounds(v ? '1' : '0')} /></>}
        {!src.length && <p className="hint">{tx('Cần có phụ đề gốc trước: mở file, hoặc tạo từ âm thanh ở trên.')}</p>}
        {turns && !busy && <p className="hint">{tx`Cả tập tốn khoảng ${turns.tr + turns.who} lượt gọi Gemini${turns.who > 0 && tx` (${turns.who} lượt nhận diện người nói, ${turns.tr} lượt dịch)`}.`}</p>}
        <JobCard job="translate" start={tx('Đang gửi câu đầu tiên đi dịch')} />
        {engine !== 'google' && <CastBox agent={engine === 'agent'} hasKey={hasKey} />}
        {engine === 'agent' && <Fold id="dich-them-app" title={tx('Tùy chọn thêm')} note={polish === '1' ? tx('tự trau chuốt') : tx('dịch một lượt')}>
          <Seg label={tx('Cách dịch')} value={polish} onChange={setPolish} options={[['1', tx('Kỹ nhất')], ['0', tx('Tiết kiệm lượt')]]} />
          <p className="hint">{polish === '1' ? tx('Dịch xong, AI tự rà lại cả bản và sửa câu chưa hay, không cần nhắn thêm.') : tx('Chỉ dịch một lượt. Muốn trau chuốt thì bấm nút sau khi dịch xong.')}</p>
          {region}{wish}</Fold>}
        {engine === 'gemini' && <Fold id="dich-them" title={tx('Tùy chọn thêm')} note={`${model}, ${polish === '1' ? tx('kỹ nhất') : tx('tiết kiệm lượt')}`}>
          <Seg label={tx('Cách dịch')} value={polish} onChange={setPolish} options={[['1', tx('Kỹ nhất')], ['0', tx('Tiết kiệm lượt')]]} />
          <p className="hint">{polish === '1' ? tx('Dịch xong gửi bản nháp đi biên tập thêm một lượt, như có người thứ hai đọc lại.') : tx('AI vừa nháp vừa tự sửa trong một lượt. Tốn một nửa số lượt, câu có thể kém mượt hơn.')}</p>
          {region}{wish}
          <label className="field">Model<input value={model} onChange={(e) => setModel(e.target.value.trim())} /></label>
          <label className="field">{tx('Khi model này bận hoặc hết lượt')}<select value={onBusy} onChange={(e) => setOnBusy(e.target.value)}><option value="smart">{tx('Chờ một chút rồi mới đổi model (nên dùng)')}</option><option value="switch">{tx('Đổi ngay sang model khác cho nhanh')}</option><option value="wait">{tx('Chỉ dùng đúng model này')}</option></select></label>
          <Check label={tx('Hết lượt trong ngày thì chờ rồi tự dịch tiếp')} value={resume === '1'} onChange={(v) => setResume(v ? '1' : '0')} />
          {hasKey && <p className="editor-row"><span className="muted">{tx('Đã lưu API key (mã hóa trên máy).')}</span><button className="link" onClick={() => guard(async () => { await call('setKey', ''); setHasKey(false); })}>{tx('Xóa key')}</button></p>}
        </Fold>}
      </Group>
      <Group fold="ngoai" title={tx('Dùng bản dịch có sẵn')} hint={tx('Nhận SRT đã dịch, kể cả khi lệch giờ hoặc khác số câu, và file chữ mỗi dòng một câu. Giờ được lấy theo câu gốc.')}>
        <button onClick={() => openTranslation()}>{tx('Mở bản dịch')}</button>
      </Group>
      <Group fold="ngat" title={tx('Ngắt câu thông minh')} hint={tx('Ghép các mảnh của cùng một câu rồi ngắt lại ở chỗ nghỉ tự nhiên, bám theo giờ câu gốc. Câu bạn đã tự ngắt hoặc chỉnh giờ tay được giữ nguyên.')}>
        <Seg label={tx('Số dòng tối đa')} value={String(fit.maxLines)} onChange={(v) => refit({ maxLines: +v })} options={[['1', tx('Một dòng')], ['2', tx('Tối đa hai dòng')]]} />
        <Slider label={tx('Mỗi dòng tối đa')} value={fit.maxLine} min={20} max={60} show={(v) => tx`${v} ký tự`} onChange={(maxLine) => refit({ maxLine })} />
        <Slider label={tx('Tốc độ đọc tối đa')} value={fit.maxCps} min={10} max={30} show={(v) => tx`${v} ký tự/giây`} onChange={(maxCps) => refit({ maxCps })} />
        <Slider label={tx('Kéo dài thêm tối đa')} value={fit.maxExtend} min={0} max={4000} step={100} show={(v) => tx`${v / 1000} giây`} onChange={(maxExtend) => refit({ maxExtend })} />
        <button disabled={!src.length || !dst.length} onClick={() => { const s = get(), r = fitToSource(s.src, s.dst, s.fit); edit({ dst: r }); toast(tx`Đã ngắt lại. Bản dịch hiện thành ${r.length} lần.`); }}>{tx('Ngắt lại toàn bộ')}</button>
      </Group>
      <Group fold="luu" open title={tx('Lưu phụ đề ra file SRT')}>
        <div className="editor-row">
          <button disabled={!dst.length} onClick={() => saveSrt(toSrt(get().dst, get().fit), 'dich')}>{tx('Bản dịch')}</button>
          <button disabled={!src.length} onClick={() => saveSrt(toSrt(get().src, get().fit), 'goc')}>{tx('Bản gốc')}</button>
        </div>
      </Group>
    </>
  );
}
export const saveSrt = (text: string, tag: string) => guard(async () => {
  const v = get().videoPath, f = await call<string | null>('pickSave', 'srt', (v ? v.replace(/\.[^.\\/]+$/, '') : 'phu-de') + `.${tag}.srt`);
  if (f) { await call('writeText', f, '\uFEFF' + text); toast(tx('Đã lưu phụ đề.'), 'info', { label: tx('Mở thư mục'), run: () => call('reveal', f) }); }
});

/* ---------------- Kiểu chữ ---------------- */
const BUILTIN = ['Be Vietnam Pro', 'Roboto Condensed', 'Oswald', 'Baloo 2', 'Lora', 'Anton', 'Bangers', 'JetBrains Mono'];
const PRESETS: [string, Partial<TextStyle>][] = [
  [tx('Trắng viền đen'), { color: '#FFFFFF', outlineColor: '#000000', outlineWidth: 5, shadowSize: 4, bgMode: 'none' }],
  [tx('Vàng viền đen'), { color: '#FFE14D', outlineColor: '#000000', outlineWidth: 5, shadowSize: 3, bgMode: 'none' }],
  [tx('Nền đen mờ'), { color: '#FFFFFF', outlineWidth: 0, shadowSize: 0, bgMode: 'line', bgColor: '#000000', bgOpacity: 0.65 }],
  [tx('Khung vàng chữ đen'), { color: '#141414', outlineWidth: 0, shadowSize: 0, bgMode: 'box', bgColor: '#FFD93B', bgOpacity: 1 }],
  [tx('Chỉ bóng đổ'), { color: '#FFFFFF', outlineWidth: 0, shadowSize: 8, bgMode: 'none' }],
];
export function StylePanel() {
  const style = useApp((s) => s.style);
  const [who, setWho] = useState<'dst' | 'src'>('dst');
  const [fonts, setFonts] = useState<string[]>([]);
  const target = style.show === 'both' ? who : 'dst';
  const t = style[target];
  const put = (p: Partial<TextStyle>) => setStyle({ [target]: { ...t, ...p } }, 'st' + Object.keys(p).join());
  const loadFonts = () => { if (!fonts.length && window.queryLocalFonts) window.queryLocalFonts().then((f) => setFonts([...new Set(f.map((x) => x.family))].filter((x) => !BUILTIN.includes(x)).sort()), () => {}); };
  return (
    <>
      <Group title={tx('Hiện trên video')}>
        <Seg label={tx('Hiện')} value={style.show} onChange={(show) => setStyle({ show }, '')} options={[['dst', tx('Bản dịch')], ['src', tx('Bản gốc')], ['both', tx('Song ngữ')]]} />
        {style.show === 'both' && <>
          <Seg label={tx('Vị trí câu gốc')} value={style.srcPosition} onChange={(srcPosition) => setStyle({ srcPosition }, '')} options={[['above', tx('Gốc ở trên')], ['below', tx('Gốc ở dưới')]]} />
          <Slider label={tx('Cách nhau')} value={style.gap} min={0} max={60} onChange={(gap) => setStyle({ gap })} />
          <Seg label={tx('Đang chỉnh kiểu cho')} value={who} onChange={setWho} options={[['dst', tx('Chỉnh câu dịch')], ['src', tx('Chỉnh câu gốc')]]} />
        </>}
      </Group>
      <Group title={tx('Mẫu có sẵn')}><div className="presets">{PRESETS.map(([n, p]) => (
        <button key={n} onClick={() => put(p)}><span style={{ color: p.color, background: p.bgMode === 'none' ? 'transparent' : p.bgColor, WebkitTextStroke: p.outlineWidth ? '3px #000' : undefined, paintOrder: 'stroke fill', textShadow: p.shadowSize! > 5 ? '1px 2px 4px #000' : undefined }}>{tx('Chữ mẫu')}</span><small>{n}</small></button>))}</div></Group>
      <Group title={tx('Chữ')}>
        <label className="field">{tx('Phông')}<select value={t.fontFamily} onPointerDown={loadFonts} onFocus={loadFonts} onChange={(e) => put({ fontFamily: e.target.value })}>
          <optgroup label={tx('Có sẵn, đủ dấu tiếng Việt')}>{BUILTIN.map((f) => <option key={f}>{f}</option>)}</optgroup>
          {fonts.length > 0 && <optgroup label={tx('Phông trong máy')}>{fonts.map((f) => <option key={f}>{f}</option>)}</optgroup>}
          {!BUILTIN.includes(t.fontFamily) && !fonts.includes(t.fontFamily) && <option>{t.fontFamily}</option>}
        </select></label>
        <Slider label={tx('Cỡ chữ')} value={t.fontSize} min={18} max={140} onChange={(fontSize) => put({ fontSize })} />
        <p className="hint">{tx('Câu nào rộng quá khung sẽ tự thu nhỏ để vừa số dòng đã chọn trong thẻ Dịch.')}</p>
        <div className="editor-row"><Check label={tx('Đậm')} value={t.bold} onChange={(bold) => put({ bold })} /><Check label={tx('Nghiêng')} value={t.italic} onChange={(italic) => put({ italic })} /><Check label={tx('In hoa')} value={t.uppercase} onChange={(uppercase) => put({ uppercase })} /></div>
      </Group>
      <Group fold="khoang-cach" title={tx('Khoảng cách và canh lề')}>
        <Slider label={tx('Cách chữ')} value={t.letterSpacing} min={-3} max={20} step={0.5} onChange={(letterSpacing) => put({ letterSpacing })} />
        <Slider label={tx('Cách dòng')} value={t.lineHeight} min={0.9} max={2} step={0.05} onChange={(lineHeight) => put({ lineHeight })} />
        <Seg label={tx('Canh lề')} value={t.align} onChange={(align) => put({ align })} options={[['left', tx('Trái')], ['center', tx('Giữa')], ['right', tx('Phải')]]} />
      </Group>
      <Group fold="mau" title={tx('Màu, viền, bóng')}>
        <div className="editor-row"><Color label={tx('Chữ')} value={t.color} onChange={(color) => put({ color })} /><Color label={tx('Viền')} value={t.outlineColor} onChange={(outlineColor) => put({ outlineColor })} /><Color label={tx('Bóng')} value={t.shadowColor} onChange={(shadowColor) => put({ shadowColor })} /></div>
        <Slider label={tx('Độ dày viền')} value={t.outlineWidth} min={0} max={16} step={0.5} onChange={(outlineWidth) => put({ outlineWidth })} />
        <Slider label={tx('Bóng đổ')} value={t.shadowSize} min={0} max={20} onChange={(shadowSize) => put({ shadowSize })} />
      </Group>
      <Group fold="nen" title={tx('Nền')}>
        <Seg label={tx('Kiểu nền')} value={t.bgMode} onChange={(bgMode) => put({ bgMode })} options={[['none', tx('Không')], ['line', tx('Theo dòng')], ['box', tx('Cả khối')]]} />
        {t.bgMode !== 'none' && <>
          <Color label={tx('Màu nền')} value={t.bgColor} onChange={(bgColor) => put({ bgColor })} />
          <Slider label={tx('Độ đậm')} value={t.bgOpacity} min={0} max={1} step={0.05} show={(v) => `${Math.round(v * 100)}%`} onChange={(bgOpacity) => put({ bgOpacity })} />
          <Slider label={tx('Đệm ngang')} value={t.bgPadX} min={0} max={60} onChange={(bgPadX) => put({ bgPadX })} />
          <Slider label={tx('Đệm dọc')} value={t.bgPadY} min={0} max={40} onChange={(bgPadY) => put({ bgPadY })} />
          <Slider label={tx('Bo góc')} value={t.bgRadius} min={0} max={40} onChange={(bgRadius) => put({ bgRadius })} />
        </>}
      </Group>
      <Group fold="vi-tri" title={tx('Vị trí')} hint={tx('Có thể kéo thẳng phụ đề trên khung video.')}>
        <div className="editor-row"><button onClick={() => setStyle({ x: 0.5, y: 0.94 }, '')}>{tx('Dưới')}</button><button onClick={() => setStyle({ x: 0.5, y: 0.56 }, '')}>{tx('Giữa')}</button><button onClick={() => setStyle({ x: 0.5, y: 0.17 }, '')}>{tx('Trên')}</button></div>
        <Slider label={tx('Ngang')} value={style.x} min={0} max={1} step={0.005} show={(v) => `${Math.round(v * 100)}%`} onChange={(x) => setStyle({ x }, 'x')} />
        <Slider label={tx('Dọc')} value={style.y} min={0.08} max={1} step={0.005} show={(v) => `${Math.round(v * 100)}%`} onChange={(y) => setStyle({ y }, 'y')} />
        <Slider label={tx('Bề ngang tối đa')} value={style.maxWidth} min={0.3} max={1} step={0.01} show={(v) => `${Math.round(v * 100)}%`} onChange={(maxWidth) => setStyle({ maxWidth }, 'mw')} />
      </Group>
      <div className="editor-row pad"><button onClick={() => put(defaultText)}>{tx('Về kiểu mặc định')}</button></div>
    </>
  );
}

/* ---------------- Thuyết minh ---------------- */
const VOICES: [string, string][] = [
  ['vi-VN-HoaiMyNeural', tx('Hoài My, nữ (Việt)')], ['vi-VN-NamMinhNeural', tx('Nam Minh, nam (Việt)')],
  ['en-US-AvaMultilingualNeural', tx('Ava, nữ, đọc nhiều thứ tiếng')], ['en-US-EmmaMultilingualNeural', tx('Emma, nữ, đọc nhiều thứ tiếng')],
  ['en-US-AndrewMultilingualNeural', tx('Andrew, nam, đọc nhiều thứ tiếng')], ['en-US-BrianMultilingualNeural', tx('Brian, nam, đọc nhiều thứ tiếng')],
  ['zh-CN-XiaoxiaoNeural', tx('Xiaoxiao, nữ (Trung)')], ['zh-CN-YunxiNeural', 'Yunxi, nam (Trung)'], ['ja-JP-NanamiNeural', tx('Nanami, nữ (Nhật)')], ['ja-JP-KeitaNeural', tx('Keita, nam (Nhật)')],
  ['ko-KR-SunHiNeural', tx('SunHi, nữ (Hàn)')], ['ko-KR-InJoonNeural', tx('InJoon, nam (Hàn)')], ['google:vi', tx('Google tiếng Việt (dự phòng)')], ['google:en', tx('Google tiếng Anh (dự phòng)')],
];
let extra: [string, string][] = [];
function VoiceSelect({ value, onChange, allowDefault }: { value: string; onChange: (v: string) => void; allowDefault?: boolean }) {
  const [, tick] = useState(0);
  const load = () => { if (!extra.length) call<{ id: string; locale: string; gender: string }[]>('voices').then((v) => { extra = v.filter((x) => !VOICES.some((k) => k[0] === x.id)).map((x) => [x.id, `${x.id.replace(/Neural$/, '').replace(/^\w+-\w+-/, '')}, ${x.gender === 'Male' ? 'nam' : 'nữ'} (${x.locale})`]); tick((n) => n + 1); }, () => {}); };
  return (
    <select value={value} onFocus={load} onChange={(e) => onChange(e.target.value)}>
      {allowDefault && <option value="">{tx('Giọng chung')}</option>}
      {VOICES.map(([id, n]) => <option key={id} value={id}>{n}</option>)}
      {extra.length > 0 && <optgroup label={tx('Tất cả giọng khác')}>{extra.map(([id, n]) => <option key={id} value={id}>{n}</option>)}</optgroup>}
      {value && !VOICES.concat(extra).some((v) => v[0] === value) && <option value={value}>{value}</option>}
    </select>
  );
}
export function DubPanel() {
  const dub = useApp((s) => s.dub), src = useApp((s) => s.src), dst = useApp((s) => s.dst), clips = useApp((s) => s.clips), busy = useApp((s) => s.busy.tts);
  const slots = useSlots();
  const units = useMemo(() => dubUnits(src, dst, dub), [src, dst, dub]);
  const need = units.filter((u) => !clips[clipKey(u, dub)]);
  const late = slots.filter((s) => s.late > 400), fast = slots.filter((s) => s.rate >= dub.maxSpeed - 0.01);

  const make = async (list = need) => {
    const total = new Map(list.map((u) => [clipKey(u, dub), u]));
    let n = 0, fails = 0;
    const got: Record<string, DubClip> = {};
    let at = 0;
    const paint = (force = false) => {
      if (!force && Date.now() - at < 300) return;
      at = Date.now();
      useApp.setState((s) => ({ clips: { ...s.clips, ...got } }));
      if (get().busy.tts) setBusy('tts', { label: tx`Đang tạo giọng đọc, xong ${n}/${total.size} câu`, p: n / total.size });
    };
    const offs = [on('clip', (c: DubClip) => { got[c.key] = c; n++; paint(n === total.size); }), on('clipFail', () => { fails++; })];
    const ok = await task('tts', tx('Đang kết nối dịch vụ giọng đọc'), async () => { await call('tts', [...total].map(([key, u]) => ({ key, text: u.text, voice: u.voice, rate: dub.rate, pitch: dub.pitch }))); return true; });
    paint(true); offs.forEach((f) => f());
    if (ok) { const text = fails ? tx`Đã đọc ${n}/${total.size} câu, còn ${fails} câu lỗi. Bấm tạo lại để thử tiếp.` : tx`Đã đọc xong ${n} câu. Bấm phát để nghe.`; finish('tts', !fails, text); toast(text); }
    if (!dub.enabled && Object.keys(got).length) setDub({ enabled: true }, '');
  };
  return (
    <>
      <Group title={tx('Giọng đọc')}>
        <Check label={tx('Bật thuyết minh khi phát và khi xuất')} value={dub.enabled} onChange={(enabled) => setDub({ enabled }, '')} />
        <Seg label={tx('Đọc theo')} value={dub.track} onChange={(track) => setDub({ track }, '')} options={[['dst', tx('Đọc bản dịch')], ['src', tx('Đọc bản gốc')]]} />
        <label className="field">{tx('Giọng')}<VoiceSelect value={dub.voice} onChange={(voice) => setDub({ voice }, '')} /></label>
        <Slider label={tx('Tốc độ')} value={dub.rate} min={-40} max={60} step={5} show={(v) => `${v > 0 ? '+' : ''}${v}%`} onChange={(rate) => setDub({ rate })} />
        <Slider label={tx('Cao độ')} value={dub.pitch} min={-40} max={40} step={5} show={(v) => `${v > 0 ? '+' : ''}${v} Hz`} onChange={(pitch) => setDub({ pitch })} />
        <Check label={tx('Đọc liền mạch các câu bị ngắt từ một câu gốc')} value={dub.joinSplit} onChange={(joinSplit) => setDub({ joinSplit }, '')} />
        <div className="editor-row">
          <button className="primary" disabled={!need.length || !!busy} onClick={() => make()}>{need.length ? tx`Tạo giọng đọc ${need.length} câu` : units.length ? tx('Đã có đủ giọng đọc') : tx('Chưa có câu để đọc')}</button>
        </div>
        <JobCard job="tts" start={tx('Đang kết nối dịch vụ giọng đọc')} />
        <p className="hint">{tx('Cần mạng: chữ được gửi tới dịch vụ đọc của Microsoft hoặc Google. Sửa câu nào chỉ phải đọc lại câu đó.')}</p>
      </Group>
      <Group fold="am-luong" title={tx('Âm lượng')}>
        <Slider label={tx('Giọng đọc')} value={dub.volume} min={0} max={2} step={0.05} show={(v) => `${Math.round(v * 100)}%`} onChange={(volume) => setDub({ volume })} />
        <Slider label={tx('Tiếng gốc khi đang đọc')} value={dub.duckVolume} min={0} max={1} step={0.05} show={(v) => `${Math.round(v * 100)}%`} onChange={(duckVolume) => setDub({ duckVolume })} />
        <Slider label={tx('Tiếng gốc lúc khác')} value={dub.originalVolume} min={0} max={1} step={0.05} show={(v) => `${Math.round(v * 100)}%`} onChange={(originalVolume) => setDub({ originalVolume })} />
        {dub.volume > 1 && <p className="hint">{tx('Khi nghe thử, giọng đọc chỉ to tối đa 100%. Video xuất ra sẽ đúng mức đã chọn.')}</p>}
      </Group>
      <Group fold="kip-gio" title={tx('Đọc cho kịp giờ')} hint={tx('Câu đọc dài hơn phụ đề sẽ được đọc nhanh lên, nhiều nhất tới mức này. Vẫn chưa kịp thì câu sau lùi lại.')}>
        <Slider label={tx('Nhanh tối đa')} value={dub.maxSpeed} min={1} max={2.5} step={0.05} show={(v) => `${v.toFixed(2)}x`} onChange={(maxSpeed) => setDub({ maxSpeed })} />
        {slots.length > 0 && <p className={late.length ? 'warn' : 'muted'}>{late.length ? tx`${late.length} câu bị đọc trễ hơn 0,4 giây.` : tx('Mọi câu đều đọc kịp giờ.')}{fast.length > 0 && tx` ${fast.length} câu chạm mức nhanh tối đa.`}</p>}
        {late.slice(0, 6).map((s) => <button key={s.unit.id} className="late" onClick={() => { set({ sel: { track: dub.track, id: s.unit.id }, tab: 'cue' }); clock.seek(s.unit.start); }}>{formatTime(s.unit.start, '.').slice(3, 8)} {s.unit.text}</button>)}
      </Group>
    </>
  );
}

export { keep, pref };
