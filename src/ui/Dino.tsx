import { tx } from '../core/i18n';
import { useEffect, useState } from 'react';
import { clock, get, set, useApp } from './store';

/** Dino, linh vật của Phương. Cùng hình với chú Dino ở portfolio, thêm vài tâm trạng cho hợp công việc ở đây. */
export type Mood = 'idle' | 'run' | 'sleep' | 'listen';

const LINE = '#064e3b';
export function Dino({ mood = 'idle', size = 40 }: { mood?: Mood; size?: number }) {
  return (
    <svg className={`dino ${mood}`} viewBox="0 0 64 64" width={size} height={size} fill="none" aria-hidden>
      <g className="d-body">
        <path className="d-tail" d="M18 40C9 42 5 35 7 29 11 33 15 34 21 33Z" fill="#10b981" stroke={LINE} strokeWidth="2.5" strokeLinejoin="round" />
        <path d="M23 19 19 14 26 16 24 10 30 14 32 9 35 15" fill="#f59e0b" stroke={LINE} strokeWidth="2" strokeLinejoin="round" />
        <rect className="d-back" x="22" y="46" width="7" height="9" rx="3.5" fill="#059669" stroke={LINE} strokeWidth="2.2" />
        <path d="M20 34C20 25 27 21 35 22 43 23 47 30 46 39 45 47 39 50 30 50 22 50 20 43 20 34Z" fill="#34d399" stroke={LINE} strokeWidth="2.5" />
        <ellipse cx="36" cy="39" rx="7.5" ry="9" fill="#ecfdf5" />
        <path d="M26 20C26 11 34 8 44 9 53 10 57 16 56 23 55 29 48 31 39 30 30 30 26 26 26 20Z" fill="#34d399" stroke={LINE} strokeWidth="2.5" />
        <ellipse cx="43" cy="24" rx="3.2" ry="1.8" fill="#fb7185" opacity=".75" />
        {mood === 'sleep' ? <path d="M43 18Q46 21 49 18" stroke="#05070c" strokeWidth="2.2" strokeLinecap="round" />
          : <><circle cx="46" cy="18" r="3" fill="#05070c" /><circle cx="47" cy="17" r="1.1" fill="#fff" /></>}
        <path d="M47 25Q51 27 54 24" stroke={LINE} strokeWidth="2" strokeLinecap="round" />
        <path d="M51 25.5 52.5 28 53.5 25" fill="#fff" stroke={LINE} strokeLinejoin="round" />
        <path d="M41 34C46 34 49 36 48 39 46 40 43 39 41 38" fill="#34d399" stroke={LINE} strokeWidth="2.2" strokeLinecap="round" />
        <rect className="d-front" x="33" y="46" width="7" height="9" rx="3.5" fill="#34d399" stroke={LINE} strokeWidth="2.2" />
        {mood === 'listen' && <><path d="M31 21C29 5 46 2 50 10" stroke="#c2a5f2" strokeWidth="3.4" strokeLinecap="round" /><rect x="27" y="15" width="8" height="12" rx="4" fill="#c2a5f2" stroke="#3b2a5c" strokeWidth="2" /></>}
      </g>
      {mood === 'sleep' && <text className="d-z" x="55" y="10" fill="#a9b6c5" fontSize="11" fontWeight="700">z</text>}
    </svg>
  );
}

/** Thanh tiến độ có Dino chạy ở đầu vạch. */
export function DinoProgress({ p, size = 34 }: { p: number | null; size?: number }) {
  return (
    <div className="dino-run" style={{ paddingTop: size - 6 }}>
      <i style={{ left: `${(p ?? 0) * 100}%` }}><Dino mood={p == null ? 'idle' : 'run'} size={size} /></i>
      <progress value={p ?? undefined} max={1} />
    </div>
  );
}

const about = () => set({
  ask: {
    title: 'PhuDe Studio', body: tx('Dino và Trần Nhã Phương cùng làm. Dino chỉ ở trong ứng dụng, không bao giờ in lên video của bạn.'),
    options: [{ label: tx('GitHub của Phương'), run: () => window.open('https://github.com/RyanTran-825') }],
  },
});

/** Dino trên góc trái: chạy khi có việc, đeo tai nghe khi bật thuyết minh, ngủ khi để yên 90 giây. */
export function DinoBrand() {
  const working = useApp((s) => Object.keys(s.busy).length > 0), dub = useApp((s) => s.dub.enabled);
  const [asleep, setAsleep] = useState(false);
  useEffect(() => {
    let last = Date.now();
    const wake = () => { last = Date.now(); setAsleep(false); };
    const id = setInterval(() => { if (clock.playing || Object.keys(get().busy).length) last = Date.now(); if (Date.now() - last > 90000) setAsleep(true); }, 5000);
    const ev = ['pointermove', 'pointerdown', 'keydown', 'wheel'];
    ev.forEach((e) => addEventListener(e, wake, { passive: true }));
    return () => { clearInterval(id); ev.forEach((e) => removeEventListener(e, wake)); };
  }, []);
  return (
    <button className="brand" onClick={about} title={tx('Về ứng dụng này')}>
      <Dino size={36} mood={working ? 'run' : asleep ? 'sleep' : dub ? 'listen' : 'idle'} />
      <strong><span>Phụ</span> <span>Đề</span></strong>
    </button>
  );
}
