import { ReactNode, useEffect, useState } from 'react';
import { formatTime, parseTime } from '../core/srt';

const PATHS: Record<string, string> = {
  play: 'M7 4.5v15l12-7.5z', pause: 'M6 5h4v14H6zM14 5h4v14h-4z', prev: 'M17 5v14l-9-7zM6 5h2v14H6z', next: 'M7 5v14l9-7zM16 5h2v14h-2z',
  undo: 'M8 5 3 10l5 5v-3.5h6a3.5 3.5 0 0 1 0 7H9V21h5a6 6 0 0 0 0-12H8z', redo: 'M16 5l5 5-5 5v-3.5h-6a3.5 3.5 0 0 0 0 7h5V21h-5a6 6 0 0 1 0-12h6z',
  lock: 'M7 10V7a5 5 0 0 1 10 0v3h1v10H6V10zm2 0h6V7a3 3 0 0 0-6 0z', x: 'M6 7.4 7.4 6 12 10.6 16.6 6 18 7.4 13.4 12l4.6 4.6-1.4 1.4-4.6-4.6L7.4 18 6 16.6l4.6-4.6z',
};
export const Icon = ({ n }: { n: string }) => <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden><path fill="currentColor" d={PATHS[n]} /></svg>;

export function TimeInput({ value, onChange, label }: { value: number; onChange: (ms: number) => void; label: string }) {
  const [text, setText] = useState<string | null>(null);
  useEffect(() => setText(null), [value]);
  const commit = () => { if (text != null) { const t = parseTime(text); if (t != null) onChange(t); setText(null); } };
  return (
    <input className="time-input" aria-label={label} title={`${label}. Phím lên/xuống: 0,1 giây; giữ Shift: 1 giây`} value={text ?? formatTime(value)}
      onChange={(e) => setText(e.target.value)} onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') commit();
        if (e.key === 'ArrowUp' || e.key === 'ArrowDown') { e.preventDefault(); onChange(Math.max(0, value + (e.key === 'ArrowUp' ? 1 : -1) * (e.shiftKey ? 1000 : 100))); }
      }} />
  );
}

export const Group = ({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) => (
  <section className="group"><h3>{title}</h3>{hint && <p className="hint">{hint}</p>}{children}</section>
);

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
