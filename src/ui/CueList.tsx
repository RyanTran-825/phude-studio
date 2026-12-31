import { tx } from '../core/i18n';
import { useEffect, useMemo, useRef, useState } from 'react';
import { clock, openSource, openTranslation, set, useApp } from './store';
import { Cue, DstCue, Track } from '../core/types';
import { formatTime } from '../core/srt';
import { cps } from '../core/timing';
import { roughCues, untranslated } from '../core/units';
import { Dino } from './Dino';
import { speakerName, useSeries } from './cast';

interface Row { track: Track; cue: Cue | DstCue; n?: number }
const H = 34;

export function CueList() {
  const src = useApp((s) => s.src), dst = useApp((s) => s.dst), sel = useApp((s) => s.sel), maxCps = useApp((s) => s.fit.maxCps);
  const [q, setQ] = useState(''), [want, setWant] = useState('all');
  /** Các bộ lọc có việc để làm: mã những câu cần chú ý */
  const todo = useMemo(() => {
    const fast = dst.filter((d) => cps(d) > maxCps * 1.15), rough = roughCues(src, dst), none = dst.length ? untranslated(src, dst) : [];
    const kin = (ids: string[]) => { const s = new Set(ids); return new Set([...ids, ...dst.filter((d) => d.srcIds.some((id) => s.has(id))).map((d) => d.id)]); };
    return ([
      ['unsure', tx('Nghe chưa rõ'), src.filter((c) => c.unsure).length, () => kin(src.filter((c) => c.unsure).map((c) => c.id))],
      ['none', tx('Chưa dịch'), none.length, () => kin(none.map((c) => c.id))],
      ['rough', tx('Chưa trau chuốt'), rough.length, () => kin(rough.map((c) => c.id))],
      ['fast', tx('Hiện quá nhanh'), fast.length, () => new Set(fast.flatMap((d) => [d.id, ...d.srcIds]))],
    ] as [string, string, number, () => Set<string>][]).filter((x) => x[2] > 0);
  }, [src, dst, maxCps]);
  const filter = todo.find((x) => x[0] === want);
  const [top, setTop] = useState(0), [h, setH] = useState(600);
  const [active, setActive] = useState('');
  const box = useRef<HTMLDivElement>(null), series = useSeries();

  const rows = useMemo(() => {
    const kids = new Map<string, DstCue[]>(), loose: DstCue[] = [], ids = new Set(src.map((c) => c.id));
    for (const d of dst) { const k = d.srcIds[0]; if (k && ids.has(k)) kids.set(k, [...(kids.get(k) ?? []), d]); else loose.push(d); }
    const out: Row[] = [];
    let j = 0;
    src.forEach((c, i) => {
      while (j < loose.length && loose[j].start < c.start) out.push({ track: 'dst', cue: loose[j++] });
      out.push({ track: 'src', cue: c, n: i + 1 });
      for (const d of kids.get(c.id) ?? []) out.push({ track: 'dst', cue: d });
    });
    while (j < loose.length) out.push({ track: 'dst', cue: loose[j++] });
    const k = q.trim().toLowerCase();
    const only = filter?.[3]();
    return out.filter((r) => (!k || r.cue.text.toLowerCase().includes(k) || !!speakerName(series, r.cue)?.toLowerCase().includes(k)) && (!only || only.has(r.cue.id)));
  }, [src, dst, q, filter, series]);
  const alone = useMemo(() => { const ids = new Set(src.map((c) => c.id)); return (c: DstCue) => !ids.has(c.srcIds[0]); }, [src]);

  useEffect(() => { const ro = new ResizeObserver(([e]) => setH(e.contentRect.height)); if (box.current) ro.observe(box.current); return () => ro.disconnect(); }, [rows.length > 0]);
  useEffect(() => {
    const f = () => {
      const t = clock.t;
      const r = rows.find((x) => x.track === (dst.length ? 'dst' : 'src') && x.cue.start <= t && x.cue.end > t);
      setActive(r?.cue.id ?? '');
    };
    clock.listeners.add(f);
    return () => { clock.listeners.delete(f); };
  }, [rows, dst.length]);
  const reveal = (id: string) => {
    const i = rows.findIndex((r) => r.cue.id === id), el = box.current;
    if (i < 0 || !el) return;
    if (i * H < el.scrollTop + H || i * H > el.scrollTop + el.clientHeight - H * 2) el.scrollTop = i * H - el.clientHeight / 3;
  };
  useEffect(() => { if (sel) reveal(sel.id); }, [sel?.id]);
  useEffect(() => { if (active && clock.playing) reveal(active); }, [active]);

  if (!src.length && !dst.length)
    return (
      <aside className="list empty">
        <Dino size={56} mood="sleep" />
        <p>{tx('Chưa có phụ đề nên Dino đang ngủ.')}</p>
        <button className="primary" onClick={() => openSource()}>{tx('Mở phụ đề gốc')}</button>
        <button onClick={() => openTranslation()}>{tx('Mở bản đã dịch')}</button>
        <button onClick={() => set({ tab: 'translate' })}>{tx('Chưa có phụ đề, tạo từ âm thanh')}</button>
        <p className="hint">{tx('Nhận SRT, VTT, ASS. Phụ đề chia nhiều phần thì chọn hết các file cùng lúc.')}</p>
      </aside>
    );
  const a = Math.max(0, Math.floor(top / H) - 6), b = Math.min(rows.length, Math.ceil((top + h) / H) + 6);
  return (
    <aside className="list">
      <div className="list-head">
        <input type="search" title={tx`${src.length} gốc, ${dst.length} dịch`} placeholder={tx('Tìm trong phụ đề')} value={q} onChange={(e) => setQ(e.target.value)} />
        {todo.length > 0 ? <select aria-label={tx('Lọc câu')} value={filter ? want : 'all'} onChange={(e) => setWant(e.target.value)}><option value="all">{tx('Mọi câu')}</option>{todo.map(([k, l, n]) => <option key={k} value={k}>{l} ({n})</option>)}</select>
          : <span className="muted">{tx`${src.length || dst.length} câu`}</span>}
      </div>
      <div className="rows" ref={box} onScroll={(e) => setTop(e.currentTarget.scrollTop)}>
        <div style={{ height: rows.length * H, position: 'relative' }}>
          {rows.slice(a, b).map((r, i) => {
            const d = r.cue as DstCue, fast = cps(r.cue) > maxCps * 1.15;
            return (
              <button key={r.cue.id} className={`row ${r.track}${sel?.id === r.cue.id ? ' sel' : ''}${active === r.cue.id ? ' now' : ''}`} style={{ top: (a + i) * H }}
                onClick={() => { set({ sel: { track: r.track, id: r.cue.id }, tab: 'cue' }); clock.seek(r.cue.start + 1); }}>
                <span className="n">{r.n ?? ''}</span>
                <span className="t">{r.track === 'src' || alone(d) ? formatTime(r.cue.start, '.').replace(/^00:/, '').slice(0, -4) : ''}</span>
                <span className="x">{speakerName(series, r.cue) && <b className="by">{speakerName(series, r.cue)}</b>}{r.cue.text.replace(/\n/g, ' ')}</span>
                {r.cue.unsure && <span className="flag" role="img" aria-label={tx('Nghe chưa rõ')} title={tx`Nghe chưa rõ: ${r.cue.unsure.join(', ')}`} />}
                {r.track === 'dst' && d.rough && <span className="flag soft" role="img" aria-label={tx('Chưa trau chuốt')} title={tx('Mới là bản nháp, chưa được trau chuốt')} />}
                {r.track === 'dst' && fast && <span className="flag" role="img" aria-label={tx('Hiện quá nhanh')} title={tx`Hiện quá nhanh: ${Math.round(cps(d))} ký tự mỗi giây`} />}
              </button>
            );
          })}
        </div>
      </div>
    </aside>
  );
}
