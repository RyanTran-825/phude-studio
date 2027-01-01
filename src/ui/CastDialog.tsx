import { tx } from '../core/i18n';
import { useEffect, useMemo, useRef, useState } from 'react';
import { answerOf, Char, charOf, dropChar, dropPair, GROUP, joinChar, Rel, relOf, Series, setRel, staleCues } from '../core/cast';
import { newId } from '../core/types';
import { clock, get, guard, set, toast, useApp } from './store';
import { exportSeries, importSeries, patchChar, playVoice, putSeries, removeSeries, setSpeaker, shrink, startSeries, useCast, useSeries, useThis, voiceFromCue, voiceFromEpisode } from './cast';
import { translateCues } from './translate';
import { Group, Icon, Seg } from './bits';
import { call } from './native';

const WORDS = ['tôi', 'tớ', 'mình', 'em', 'anh', 'chị', 'con', 'cháu', 'bố', 'ba', 'mẹ', 'má', 'thầy', 'cô', 'ông', 'bà', 'chú', 'bác', 'dì', 'cậu', 'bạn', 'ngài', 'ta', 'ngươi', 'mày', 'tao', 'nhóc', 'tại hạ', 'các hạ'];
export const Words = () => <datalist id="xungho">{WORDS.map((w) => <option key={w} value={w} />)}</datalist>;
export const Face = ({ c, size = 34 }: { c?: Char; size?: number }) => (c?.img ? <img className="face" src={c.img} alt="" width={size} height={size} /> : <span className="face" style={{ width: size, height: size, fontSize: size * 0.42 }} aria-hidden>{(c?.name ?? '?').slice(0, 1).toUpperCase()}</span>);

/** Một chiều xưng hô, sửa tại chỗ. Dùng cả trong bảng lẫn ngay tại câu đang chọn. */
export function RelInputs({ s, from, to, focus }: { s: Series; from: string; to: string; focus?: boolean }) {
  const r = relOf(s, from, to);
  const put = (p: Partial<Rel>) => putSeries(setRel(s, from, to, p));
  return (
    <span className="rel-in">{tx('xưng')}{' '}<input list="xungho" autoFocus={focus} aria-label={tx('Tự xưng')} value={r?.self ?? ''} onChange={(e) => put({ self: e.target.value })} />{tx('gọi')}{' '}<input list="xungho" aria-label={tx('Gọi người nghe')} value={r?.call ?? ''} onChange={(e) => put({ call: e.target.value })} /></span>
  );
}

/** Gợi ý điền chiều đáp; chỉ làm khi bấm. */
function Answer({ s, from, to }: { s: Series; from: string; to: string }) {
  const r = relOf(s, from, to), q = relOf(s, to, from);
  if (!r?.self || !r.call) return null;
  const a = answerOf(r), w = [a.self && tx`xưng ${a.self}`, a.call && tx`gọi ${a.call}`].filter(Boolean).join(' ');
  if (!w || ((!a.self || a.self === q?.self) && (!a.call || a.call === q?.call))) return null;
  return <button className="link answer" onClick={() => putSeries(setRel(s, to, from, { ...(a.self ? { self: a.self } : {}), ...(a.call ? { call: a.call } : {}) }))}>{tx`Điền chiều đáp: ${w}`}</button>;
}

function Crop({ url, onDone, onClose }: { url: string; onDone: (img: string) => void; onClose: () => void }) {
  const box = useRef<HTMLDivElement>(null), [r, setR] = useState<[number, number, number, number] | null>(null);
  const down = (e: React.PointerEvent) => {
    const el = box.current!, b = el.getBoundingClientRect(), at = (x: PointerEvent | React.PointerEvent) => [Math.min(1, Math.max(0, (x.clientX - b.left) / b.width)), Math.min(1, Math.max(0, (x.clientY - b.top) / b.height))];
    const [x, y] = at(e);
    el.setPointerCapture(e.pointerId);
    const mv = (m: PointerEvent) => { const [u, v] = at(m); setR([Math.min(x, u), Math.min(y, v), Math.abs(u - x), Math.abs(v - y)]); };
    const up = () => { el.removeEventListener('pointermove', mv); el.removeEventListener('pointerup', up); };
    el.addEventListener('pointermove', mv); el.addEventListener('pointerup', up);
  };
  const ok = r && r[2] > 0.02 && r[3] > 0.02;
  return (
    <div className="crop">
      <p className="hint">{tx('Kéo chuột khoanh vùng mặt nhân vật, hoặc dùng cả hình.')}</p>
      <div className="crop-box" ref={box} onPointerDown={down}><img src={url} alt={tx('Khung hình đang xem')} draggable={false} />{r && <i style={{ left: `${r[0] * 100}%`, top: `${r[1] * 100}%`, width: `${r[2] * 100}%`, height: `${r[3] * 100}%` }} />}</div>
      <div className="editor-row"><button className="primary" onClick={() => guard(async () => onDone(await shrink(url, ok ? r! : undefined)))}>{ok ? tx('Dùng vùng này') : tx('Dùng cả hình')}</button><button onClick={onClose}>{tx('Thôi')}</button></div>
    </div>
  );
}

function Person({ s, c }: { s: Series; c: Char }) {
  const [frame, setFrame] = useState<string | null>(null), [over, setOver] = useState(false), video = useApp((x) => x.video);
  const put = (p: Partial<Char>) => patchChar(s.id, c.id, { ...p, auto: undefined });
  const file = (f?: File | null) => f && f.type.startsWith('image/') && guard(async () => { const u = URL.createObjectURL(f); try { put({ img: await shrink(u) }); } finally { URL.revokeObjectURL(u); } });
  const others = s.chars.filter((x) => x.id !== c.id), mates = others.filter((x) => relOf(s, c.id, x.id) || relOf(s, x.id, c.id)), rest = others.filter((x) => !mates.includes(x));
  if (frame) return <Crop url={frame} onClose={() => setFrame(null)} onDone={(img) => { put({ img }); setFrame(null); }} />;
  return (
    <div onPaste={(e) => { const f = [...e.clipboardData.files][0]; if (f) { e.preventDefault(); file(f); } }}>
      <div className="person">
        <div className={`portrait${over ? ' over' : ''}`} tabIndex={0} title={tx('Kéo ảnh vào đây, hoặc bấm vào rồi dán (Ctrl + V)')} onDragOver={(e) => { e.preventDefault(); e.stopPropagation(); setOver(true); }} onDragLeave={() => setOver(false)} onDrop={(e) => { e.preventDefault(); e.stopPropagation(); setOver(false); file(e.dataTransfer.files[0]); }}>
          <Face c={c} size={104} />
          <button className="link" onClick={() => guard(async () => { const u = await call<string | null>('pickImage'); if (u) put({ img: await shrink(u) }); })}>{tx('Chọn ảnh')}</button>
          <button className="link" disabled={!video} title={tx('Lấy khung hình đang dừng trong trình phát')} onClick={() => guard(async () => setFrame(await call<string>('frame', video!.path, clock.t)))}>{tx('Lấy từ video')}</button>
          <div className="voice"><b>{tx('Giọng mẫu')}</b>
            {c.voice ? <><button onClick={() => playVoice(c.voice!)}>{tx('Nghe')}</button>{c.voiceAuto && <button className="link ok-link" title={tx('Máy tự cắt. Nghe thử, đúng người thì bấm')} onClick={() => put({ voiceAuto: undefined })}>{tx('Đúng giọng')}</button>}</> : <span className="muted">{tx('Chưa có')}</span>}
            <button className="link" disabled={!video?.acodec} title={tx('Ưu tiên những câu bạn đã tự chọn người nói')} onClick={() => guard(() => voiceFromEpisode(s, c.id))}>{c.voice ? tx('Lấy lại') : tx('Lấy từ tập này')}</button>
            {c.voice && <button className="link" onClick={() => put({ voice: undefined, voiceAuto: undefined })}>{tx('Xóa')}</button>}
          </div>
        </div>
        <div className="person-fields">
          <div className="two"><label className="field">{tx('Tên trong phim')}<input value={c.name} onChange={(e) => put({ name: e.target.value })} /></label>
            <label className="field">{tx('Tên trong bản dịch')}<input placeholder={tx('Để trống nếu giữ nguyên')} value={c.vi ?? ''} onChange={(e) => put({ vi: e.target.value })} /></label></div>
          <label className="field">{tx('Tên khác, cách nhau bằng dấu phẩy')}<input value={c.alias ?? ''} onChange={(e) => put({ alias: e.target.value })} /></label>
          <Seg label={tx('Giới tính')} value={c.gender ?? ''} onChange={(gender) => put({ gender })} options={[['nam', tx('Nam')], ['nữ', tx('Nữ')], ['', tx('Khác')]]} />
          <label className="field">{tx('Mô tả cho AI')}<textarea rows={2} placeholder={tx('Tuổi, vai vế, tính cách, giọng nói')} value={c.about ?? ''} onChange={(e) => put({ about: e.target.value })} /></label>
          <div className="editor-row">
            {others.length > 0 && <select aria-label={tx('Gộp với nhân vật khác')} value="" onChange={(e) => { putSeries(joinChar(s, c.id, e.target.value)); useCast.setState({ pick: e.target.value }); }}><option value="">{tx('Trùng với người khác, gộp vào')}</option>{others.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select>}
            <button className="link" onClick={() => { putSeries(dropChar(s, c.id)); useCast.setState({ pick: null }); }}>{tx('Xóa nhân vật')}</button>
          </div>
        </div>
      </div>
      <h3>{tx('Xưng hô với từng người')}</h3>
      {!mates.length && <p className="hint">{tx`Chưa có cặp nào. Thêm người ${c.name} hay nói chuyện cùng.`}</p>}
      {mates.map((m) => <Pair key={m.id} s={s} a={c} b={m} />)}
      <div className="editor-row">
        {rest.length > 0 && <select aria-label={tx('Thêm cặp')} value="" onChange={(e) => putSeries(setRel(s, c.id, e.target.value, { self: '', call: '' }))}><option value="">{tx('Thêm người nói chuyện cùng')}</option>{rest.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select>}
        {!relOf(s, c.id, GROUP) && <button className="link" onClick={() => putSeries(setRel(s, c.id, GROUP, { self: '', call: '' }))}>{tx('Khi nói với nhiều người')}</button>}
      </div>
      {relOf(s, c.id, GROUP) && <div className="pair"><p><b>{c.name}</b>{' '}{tx('nói với nhiều người')}</p><RelInputs s={s} from={c.id} to={GROUP} /><button className="icon" title={tx('Bỏ')} onClick={() => putSeries(dropPair(s, c.id, GROUP))}><Icon n="x" /></button></div>}
    </div>
  );
}
function Pair({ s, a, b }: { s: Series; a: Char; b: Char }) {
  const r = relOf(s, a.id, b.id), q = relOf(s, b.id, a.id), fresh = r?.auto || q?.auto;
  return (
    <div className={`pair${fresh ? ' fresh' : ''}`}>
      <p><Face c={a} size={24} /><b>{a.name}</b>{' '}{tx('nói với')}{' '}<Face c={b} size={24} /><b>{b.name}</b></p><RelInputs s={s} from={a.id} to={b.id} />
      <button className="icon" title={tx('Bỏ cặp này')} onClick={() => putSeries(dropPair(s, a.id, b.id))}><Icon n="x" /></button>
      <p className="back"><b>{b.name}</b>{' '}{tx('đáp lại')}</p><RelInputs s={s} from={b.id} to={a.id} />
      <Answer s={s} from={a.id} to={b.id} />
      <input className="pair-note" placeholder={tx('Ngoại lệ, ví dụ: lúc cãi nhau thì mày tao')} value={r?.note ?? ''} onChange={(e) => putSeries(setRel(setRel(s, a.id, b.id, { note: e.target.value }), b.id, a.id, { note: e.target.value }))} />
      {fresh && <button className="link ok-link" onClick={() => putSeries(approve(s, (x) => (x.from === a.id && x.to === b.id) || (x.from === b.id && x.to === a.id), () => false))}>{tx('AI thêm, bấm nếu đúng')}</button>}
    </div>
  );
}
function Terms({ s }: { s: Series }) {
  const list = s.terms ?? [], put = (terms: Series['terms']) => putSeries({ ...s, terms }), [open, setOpen] = useState(false);
  return (
    <details className="terms" open={open} onToggle={(e) => setOpen(e.currentTarget.open)}><summary>{tx`Từ riêng dịch thống nhất (${list.length})`}</summary>
      {list.map((t, i) => <div className="term" key={i}><input aria-label={tx('Từ gốc')} value={t.src} onChange={(e) => put(list.map((x, k) => (k === i ? { ...x, src: e.target.value, auto: undefined } : x)))} /><span className="muted">{tx('dịch là')}</span><input aria-label={tx('Bản dịch')} value={t.vi} onChange={(e) => put(list.map((x, k) => (k === i ? { ...x, vi: e.target.value, auto: undefined } : x)))} /><button className="icon" title={tx('Bỏ')} onClick={() => put(list.filter((_, k) => k !== i))}><Icon n="x" /></button></div>)}
      <div className="editor-row"><button onClick={() => put([...list, { src: '', vi: '' }])}>{tx('Thêm từ')}</button>{!!s.taste?.length && <span className="muted">{tx`Đã học ${s.taste.length} câu bạn tự sửa.`}{' '}<button className="link" onClick={() => putSeries({ ...s, taste: [] })}>{tx('Quên hết')}</button></span>}</div>
    </details>
  );
}
/** Điều app AI ghi lại về phim. Sửa hay xóa dòng nào cũng được, lần dịch sau dùng theo. */
function Memo({ s }: { s: Series }) {
  const list = s.memo ?? [], put = (memo: string[]) => putSeries({ ...s, memo });
  return (
    <details className="terms"><summary>{tx`Ghi nhớ về phim (${list.length})`}</summary>
      {list.map((m, i) => <div className="term memo" key={i}><input aria-label={tx('Ghi nhớ')} value={m} onChange={(e) => put(list.map((x, k) => (k === i ? e.target.value : x)))} /><button className="icon" title={tx('Bỏ')} onClick={() => put(list.filter((_, k) => k !== i))}><Icon n="x" /></button></div>)}
      <div className="editor-row"><button onClick={() => put([...list, ''])}>{tx('Thêm ghi nhớ')}</button><span className="muted">{tx('Được gửi cho AI ở mọi tập của phim này.')}</span></div>
    </details>
  );
}
const approve = (s: Series, rel: (r: Rel) => boolean, ch: (c: Char) => boolean): Series => ({ ...s, rels: s.rels.map((r) => (rel(r) ? { ...r, auto: undefined } : r)), chars: s.chars.map((c) => (ch(c) ? { ...c, auto: undefined } : c)) });

export function CastDialog() {
  const s = useSeries(), all = useCast((x) => x.all), pick = useCast((x) => x.pick), src = useApp((x) => x.src), dst = useApp((x) => x.dst), busy = useApp((x) => x.busy.translate || x.busy.cast), videoPath = useApp((x) => x.videoPath);
  const dlg = useRef<HTMLDialogElement>(null);
  useEffect(() => { dlg.current?.showModal(); }, []);
  const close = () => useCast.setState({ open: false });
  const count = useMemo(() => { const m = new Map<string, number>(); if (s) for (const c of src) { const k = charOf(s, c.who)?.id; if (k) m.set(k, (m.get(k) ?? 0) + 1); } return m; }, [s, src]);
  const c = s && (charOf(s, pick ?? undefined) ?? null), stale = useMemo(() => (s ? staleCues(s, src, dst) : []), [s, src, dst]);
  const fresh = s ? s.chars.filter((x) => x.auto).length + s.rels.filter((r) => r.auto).length : 0;
  const pairs = useMemo(() => { const out: [Char, Char][] = []; if (s) for (const r of s.rels) { const a = charOf(s, r.from), b = charOf(s, r.to); if (a && b && !out.some(([x, y]) => x === b && y === a)) out.push([a, b]); } return out; }, [s]);
  return (
    <dialog ref={dlg} className="export cast" onCancel={(e) => { e.preventDefault(); close(); }}>
      <Words />
      <header><h2>{tx('Bảng nhân vật')}</h2>
        <select aria-label={tx('Phim')} value={s?.id ?? ''} onChange={(e) => { useThis(e.target.value || null); useCast.setState({ pick: null }); }}><option value="">{tx('Chọn phim')}</option>{all.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select>
        <button onClick={() => { useThis(startSeries(videoPath).id); useCast.setState({ pick: null }); }}>{tx('Bảng mới')}</button>
        <button title={tx('Nhập bảng do máy khác hoặc người khác gửi')} onClick={importSeries}>{tx('Nhập')}</button>{s && <button title={tx('Lưu bảng này thành file để chuyển máy hoặc chia sẻ')} onClick={() => exportSeries(s)}>{tx('Xuất')}</button>}<span className="grow" />
        <button className="icon" aria-label={tx('Đóng')} onClick={close}><Icon n="x" /></button></header>
      {!s ? <Group title={tx('Chưa chọn bảng')}><p className="hint">{tx('Mỗi phim có một bảng, dùng chung cho mọi tập. Mở video rồi bấm "Bảng mới", app tự đặt tên theo phim.')}</p></Group> : <div className="cast-body">
        <aside>
          <button className={`who${c ? '' : ' sel'}`} onClick={() => useCast.setState({ pick: null })}>{tx('Tất cả xưng hô')}</button>
          {s.chars.map((x) => <button key={x.id} className={`who${c?.id === x.id ? ' sel' : ''}`} onClick={() => useCast.setState({ pick: x.id })}><Face c={x} /><span><b>{x.name || tx('Chưa đặt tên')}</b><small>{x.auto ? tx('AI mới thêm') : count.get(x.id) ? tx`${count.get(x.id)} câu` : ''}</small></span></button>)}
          <button onClick={() => { const id = newId(); putSeries({ ...s, chars: [...s.chars, { id, name: tx('Nhân vật mới') }] }); useCast.setState({ pick: id }); }}>{tx('Thêm nhân vật')}</button>
        </aside>
        <section>
          {c ? <Person key={c.id} s={s} c={c} /> : <>
            <div className="editor-row"><label className="field grow">{tx('Tên phim')}<input value={s.name} onChange={(e) => putSeries({ ...s, name: e.target.value })} /></label>
              <button className="link" onClick={() => set({ ask: { title: tx`Xóa bảng "${s.name}"?`, body: tx('Mọi tập của phim này sẽ mất bảng nhân vật. Không hoàn tác được.'), options: [{ label: tx('Xóa bảng'), run: () => guard(() => removeSeries(s.id)) }] } })}>{tx('Xóa bảng')}</button></div>
            <Terms s={s} /><Memo s={s} />
            {!pairs.length && <p className="hint">{tx('Chưa có cặp nào. Bấm "Nhận diện nhân vật" trong thẻ Dịch để AI tự lập bảng, hoặc tự thêm nhân vật bên trái.')}</p>}
            {pairs.map(([a, b]) => <Pair key={a.id + b.id} s={s} a={a} b={b} />)}
          </>}
        </section>
      </div>}
      {s && <footer>
        <span className="muted">{stale.length ? tx`${stale.length} câu trong tập này đang dùng xưng hô khác bảng.` : fresh ? tx`${fresh} mục AI thêm, chưa xem lại.` : tx('Tự lưu, dùng chung cho mọi tập.')}</span><span className="grow" />
        {fresh > 0 && <button onClick={() => putSeries(approve(s, () => true, () => true))}>{tx('Đúng hết')}</button>}
        {stale.length > 0 && <button className="primary" disabled={!!busy} onClick={() => { close(); set({ tab: 'translate' }); translateCues(stale); }}>{tx`Dịch lại ${stale.length} câu`}</button>}
      </footer>}
    </dialog>
  );
}

/** Dòng "ai nói với ai" ngay tại câu gốc đang chọn. Sửa xưng hô ở đây là sửa cho cả phim. */
export function SpeakerRow({ id }: { id: string }) {
  const s = useSeries(), cue = useApp((x) => x.src.find((c) => c.id === id)), src = useApp((x) => x.src), dst = useApp((x) => x.dst), busy = useApp((x) => x.busy.translate);
  const stale = useMemo(() => (s ? staleCues(s, src, dst) : []), [s, src, dst]);
  if (!s || !cue) return null;
  const a = charOf(s, cue.who), to = cue.to === GROUP ? GROUP : charOf(s, cue.to)?.id;
  const opts = s.chars.map((c) => <option key={c.id} value={c.id}>{c.name}</option>);
  const pickOne = (k: 'who' | 'to') => (e: React.ChangeEvent<HTMLSelectElement>) => {
    if (e.target.value === '+') { const c: Char = { id: newId(), name: tx('Nhân vật mới') }; putSeries({ ...s, chars: [...s.chars, c] }); setSpeaker(id, { [k]: c.id }); useCast.setState({ open: true, pick: c.id }); return; }
    setSpeaker(id, { [k]: e.target.value || '?' });
  };
  return (
    <div className="speaker"><Words />
      <div className="editor-row"><Face c={a} size={28} /><select aria-label={tx('Người nói')} value={a?.id ?? ''} onChange={pickOne('who')}><option value="">{tx('Chưa rõ ai nói')}</option>{opts}<option value="+">{tx('Thêm nhân vật mới')}</option></select>
        <span className="muted">{tx('nói với')}</span><select aria-label={tx('Người nghe')} value={to ?? ''} onChange={pickOne('to')}><option value="">{tx('Chưa rõ')}</option><option value={GROUP}>{tx('Nhiều người')}</option>{opts}<option value="+">{tx('Thêm nhân vật mới')}</option></select></div>
      {a && to && a.id !== to && <><RelInputs s={s} from={a.id} to={to} />
        {to !== GROUP && <><span className="muted">{tx`${charOf(s, to)!.name} đáp lại`}</span><RelInputs s={s} from={to} to={a.id} /><Answer s={s} from={a.id} to={to} /></>}</>}
      {a && cue.whoSet && <button className="link" title={tx('Cắt tiếng của đúng câu này làm mẫu, để các tập sau AI nhận ra giọng')} onClick={() => guard(async () => { await voiceFromCue(s, cue); toast(tx`Đã lưu giọng mẫu của ${a.name}.`); })}>{tx`Dùng câu này làm giọng mẫu của ${a.name}`}</button>}
      {stale.length > 0 && <button className="link" disabled={!!busy} onClick={() => translateCues(stale)}>{tx`Dịch lại ${stale.length} câu dùng xưng hô cũ`}</button>}
    </div>
  );
}
export const openCast = (pick: string | null = null) => { if (!get().series && !useCast.getState().all.length && !get().videoPath) toast(tx('Mở video trước để app đặt tên bảng theo phim.')); useCast.setState({ open: true, pick }); };
