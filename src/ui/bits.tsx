import { tx } from '../core/i18n';
import { ReactNode, useEffect, useRef, useState } from 'react';
import { formatTime, parseTime } from '../core/srt';

const PATHS: Record<string, string> = {
  play: 'M7 4.5v15l12-7.5z', pause: 'M6 5h4v14H6zM14 5h4v14h-4z', prev: 'M17 5v14l-9-7zM6 5h2v14H6z', next: 'M7 5v14l9-7zM16 5h2v14h-2z',
  undo: 'M8 5 3 10l5 5v-3.5h6a3.5 3.5 0 0 1 0 7H9V21h5a6 6 0 0 0 0-12H8z', redo: 'M16 5l5 5-5 5v-3.5h-6a3.5 3.5 0 0 0 0 7h5V21h-5a6 6 0 0 1 0-12h6z',
  back5: 'M12 5V1.5L6.5 6 12 10.500V7a6 6 0 1 1-6 6H4a8 8 0 1 0 8-8z', fwd5: 'M12 5V1.500L17.500 6 12 10.500V7a6 6 0 1 0 6 6h2a8 8 0 1 1-8-8z',
  full: 'M4 4h6v2H6v4H4zM14 4h6v6h-2V6h-4zM4 14h2v4h4v2H4zM18 14h2v6h-6v-2h4z', small: 'M8 4h2v6H4V8h4zM14 4h2v4h4v2h-6zM4 14h6v6H8v-4H4zM14 14h6v2h-4v4h-2z',
  wide: 'M3 6h18v12H3zm2 2v8h14V8z', sound: 'M4 9.500v5h3.500L12 19V5L7.500 9.500zM14 8.500v7a4 4 0 0 0 0-7z', mute: 'M4 9.500v5h3.500L12 19V5L7.500 9.500zM15 9l1.200-1.200 2.300 2.300 2.300-2.300L22 9l-2.300 2.300L22 13.600l-1.200 1.200-2.300-2.300-2.300 2.300L15 13.600l2.300-2.300z', down: 'M6 9l6 6 6-6z',
  bell: 'M12 3a6 6 0 0 0-6 6v4.500L4 17h16l-2-3.500V9a6 6 0 0 0-6-6zM10 18.500h4a2 2 0 0 1-4 0z', belloff: 'M4.400 3 3 4.400l3.300 3.300A6 6 0 0 0 6 9v4.500L4 17h11.600l4 4 1.400-1.400zM12 3a6 6 0 0 0-3.800 1.400L18 14.200V9a6 6 0 0 0-6-6zM10 18.500h4a2 2 0 0 1-4 0z', pick: 'M4 5h2v2H4zM8 5h12v2H8zM4 11h2v2H4zM8 11h12v2H8zM4 17h2v2H4zM8 17h12v2H8z',
  lock: 'M7 10V7a5 5 0 0 1 10 0v3h1v10H6V10zm2 0h6V7a3 3 0 0 0-6 0z', x: 'M6 7.4 7.4 6 12 10.6 16.6 6 18 7.4 13.4 12l4.6 4.6-1.4 1.4-4.6-4.6L7.4 18 6 16.6l4.6-4.6z',
};
export const Icon = ({ n }: { n: string }) => <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden><path fill="currentColor" d={PATHS[n]} /></svg>;

export function TimeInput({ value, onChange, label }: { value: number; onChange: (ms: number) => void; label: string }) {
  const [text, setText] = useState<string | null>(null);
  useEffect(() => setText(null), [value]);
  const commit = () => { if (text != null) { const t = parseTime(text); if (t != null) onChange(t); setText(null); } };
  return (
    <input className="time-input" aria-label={label} title={tx`${label}. Phím lên/xuống: 0,1 giây; giữ Shift: 1 giây`} value={text ?? formatTime(value)}
      onChange={(e) => setText(e.target.value)} onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') commit();
        if (e.key === 'ArrowUp' || e.key === 'ArrowDown') { e.preventDefault(); onChange(Math.max(0, value + (e.key === 'ArrowUp' ? 1 : -1) * (e.shiftKey ? 1000 : 100))); }
      }} />
  );
}

const kept = (k: string, d: boolean) => { try { const v = localStorage.getItem(k); return v == null ? d : v === '1'; } catch { return d; } };
/** Phần gập lại được, nhớ trạng thái mở hay gập. note: tóm tắt cài đặt hiện tại, thấy được cả khi đang gập. */
export function Fold({ id, title, note, open = false, className = '', children }: { id: string; title: string; note?: ReactNode; open?: boolean; className?: string; children: ReactNode }) {
  const [on, setOn] = useState(() => kept('mo:' + id, open));
  return (
    <details className={`fold ${className}`} open={on} onToggle={(e) => { const v = e.currentTarget.open; if (v === on) return; setOn(v); try { localStorage.setItem('mo:' + id, v ? '1' : '0'); } catch { /* bỏ qua */ } }}>
      <summary><Icon n="down" /><b>{title}</b>{note && <span className="muted">{note}</span>}</summary>
      {on && <div className="fold-body">{children}</div>}
    </details>
  );
}
/** fold: phần ít dùng, mặc định gập lại cho đỡ rối. */
export const Group = ({ title, hint, fold, open, note, children }: { title: string; hint?: string; fold?: string; open?: boolean; note?: ReactNode; children: ReactNode }) => (fold
  ? <Fold id={fold} title={title} note={note} open={open} className="group">{hint && <p className="hint">{hint}</p>}{children}</Fold>
  : <section className="group"><h3>{title}</h3>{hint && <p className="hint">{hint}</p>}{children}</section>
);

/** Nút bấm ra danh sách lệnh. */
export function Menu({ label, title, items }: { label: string; title?: string; items: ([string, string, () => void] | null)[] }) {
  const [on, setOn] = useState(false), ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!on) return;
    ref.current?.querySelector<HTMLElement>('[role=menuitem]')?.focus();
    const out = (e: PointerEvent) => { if (!ref.current?.contains(e.target as Node)) setOn(false); };
    addEventListener('pointerdown', out);
    return () => removeEventListener('pointerdown', out);
  }, [on]);
  const move = (e: React.KeyboardEvent) => {
    if (!on) return;
    e.stopPropagation();
    if (e.key === 'Escape') { setOn(false); ref.current?.querySelector('button')?.focus(); }
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    const l = [...ref.current!.querySelectorAll<HTMLElement>('[role=menuitem]')], i = l.indexOf(document.activeElement as HTMLElement);
    l[(i + (e.key === 'ArrowDown' ? 1 : -1) + l.length) % l.length].focus();
  };
  return (
    <div className="menu" ref={ref} onKeyDown={move}>
      <button aria-haspopup="menu" aria-expanded={on} title={title} onClick={() => setOn(!on)}>{label}<Icon n="down" /></button>
      {on && <div role="menu">{items.map((x, i) => (x ? <button key={i} role="menuitem" onClick={() => { setOn(false); x[2](); }}><b>{x[0]}</b><small>{x[1]}</small></button> : <hr key={i} />))}</div>}
    </div>
  );
}

export function Slider({ label, value, min, max, step = 1, unit = '', onChange, show }: { label: string; value: number; min: number; max: number; step?: number; unit?: string; onChange: (v: number) => void; show?: (v: number) => string }) {
  return (
    <label className="slider"><span>{label}</span>
      <input type="range" min={min} max={max} step={step} value={value} onChange={(e) => onChange(+e.target.value)} />
      <output>{show ? show(value) : `${Math.round(value * 100) / 100}${unit}`}</output>
    </label>
  );
}
export const Color = ({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) => (
  <label className="color"><input type="color" value={value} onChange={(e) => onChange(e.target.value)} /><span>{label}</span></label>
);
export function Seg<T extends string>({ value, options, onChange, label }: { value: T; options: [T, string][]; onChange: (v: T) => void; label: string }) {
  return <div className="seg" role="radiogroup" aria-label={label}>{options.map(([v, l]) => <button key={v} role="radio" aria-checked={v === value} onClick={() => onChange(v)}>{l}</button>)}</div>;
}
export const Check = ({ label, value, onChange }: { label: string; value: boolean; onChange: (v: boolean) => void }) => (
  <label className="check"><input type="checkbox" checked={value} onChange={(e) => onChange(e.target.checked)} />{label}</label>
);
