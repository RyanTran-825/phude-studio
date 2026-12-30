import { useEffect, useMemo, useRef, useState } from 'react';
import { clock, openSource, openTranslation, set, useApp } from './store';
import { Cue, DstCue, Track } from '../core/types';
import { formatTime } from '../core/srt';
import { cps } from '../core/timing';
import { Dino } from './Dino';
import { speakerName, useSeries } from './cast';

interface Row { track: Track; cue: Cue | DstCue; n?: number }
const H = 34;

export function CueList() {
  const src = useApp((s) => s.src), dst = useApp((s) => s.dst), sel = useApp((s) => s.sel), maxCps = useApp((s) => s.fit.maxCps);
  const [q, setQ] = useState(''), [onlyUnsure, setOnly] = useState(false);
  const unsure = useMemo(() => src.filter((c) => c.unsure).length, [src]);
  const filter = onlyUnsure && unsure > 0;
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
    return out.filter((r) => (!k || r.cue.text.toLowerCase().includes(k) || !!speakerName(series, r.cue)?.toLowerCase().includes(k)) && (!filter || r.cue.unsure));
  }, [src, dst, q, filter, series]);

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
        <p>Chưa có phụ đề nên Dino đang ngủ.</p>
        <button className="primary" onClick={() => openSource()}>Mở phụ đề gốc</button>
        <button onClick={() => openTranslation()}>Mở bản đã dịch</button>
        <button onClick={() => set({ tab: 'translate' })}>Chưa có phụ đề, tạo từ âm thanh</button>
        <p className="hint">Nhận SRT, VTT, ASS. Phụ đề chia nhiều phần thì chọn hết các file cùng lúc.</p>
      </aside>
    );
  const a = Math.max(0, Math.floor(top / H) - 6), b = Math.min(rows.length, Math.ceil((top + h) / H) + 6);
  return (
    <aside className="list">
      <div className="list-head">
        <input type="search" placeholder="Tìm trong phụ đề" value={q} onChange={(e) => setQ(e.target.value)} />
        <span className="muted">{src.length} gốc, {dst.length} dịch</span>
      </div>
      {unsure > 0 && <label className="check unsure-filter"><input type="checkbox" checked={onlyUnsure} onChange={(e) => setOnly(e.target.checked)} />Chỉ hiện {unsure} câu cần nghe lại</label>}
      <div className="rows" ref={box} onScroll={(e) => setTop(e.currentTarget.scrollTop)}>
        <div style={{ height: rows.length * H, position: 'relative' }}>
          {rows.slice(a, b).map((r, i) => {
            const d = r.cue as DstCue, fast = cps(r.cue) > maxCps * 1.15;
            return (
              <button key={r.cue.id} className={`row ${r.track}${sel?.id === r.cue.id ? ' sel' : ''}${active === r.cue.id ? ' now' : ''}`} style={{ top: (a + i) * H }}
                onClick={() => { set({ sel: { track: r.track, id: r.cue.id }, tab: 'cue' }); clock.seek(r.cue.start + 1); }}>
                <span className="n">{r.n ?? ''}</span>
                <span className="t">{formatTime(r.cue.start, '.').replace(/^00:/, '').slice(0, -2)}</span>
                <span className="x">{speakerName(series, r.cue) && <b className="by">{speakerName(series, r.cue)}</b>}{r.cue.text.replace(/\n/g, ' ')}</span>
                {r.cue.unsure && <span className="flag" title={`Nghe chưa rõ: ${r.cue.unsure.join(', ')}`}>nghe lại</span>}
                {r.track === 'dst' && fast && <span className="flag" title={`Hiện quá nhanh: ${Math.round(cps(d))} ký tự mỗi giây`}>nhanh</span>}
              </button>
            );
          })}
        </div>
      </div>
    </aside>
  );
}
