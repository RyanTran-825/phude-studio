import { tx } from '../core/i18n';
import { useEffect, useState } from 'react';
import { Busy, useApp } from './store';
import { call } from './native';
import { Dino, DinoProgress } from './Dino';

const left = (b: Busy) => {
  const s = (Date.now() - (b.since ?? Date.now())) / 1000;
  if (!b.p || b.p < 0.02 || s < 4) return '';
  const r = (s / b.p) * (1 - b.p);
  return r > 90 ? tx`còn khoảng ${Math.round(r / 60)} phút` : tx`còn khoảng ${Math.max(1, Math.round(r / 5) * 5)} giây`;
};
const pct = (b: Busy) => (b.p == null ? '' : `${Math.floor(b.p * 100)}%`);

/** Dải báo việc đang chạy, luôn thấy được dù đang mở thẻ nào. */
export function JobStrip() {
  const jobs = Object.values(useApp((s) => s.busy)).filter((b) => b.job !== 'export');
  if (!jobs.length) return null;
  return (
    <div className="jobstrip" role="status">
      {jobs.map((b) => (
        <div key={b.job}>
          <Dino size={26} mood="run" /><b>{b.label}</b><progress value={b.p ?? undefined} max={1} /><span className="pct">{pct(b)}</span><span className="muted">{left(b)}</span>
          <button onClick={() => call('cancel', b.job)}>{tx('Dừng')}</button>
        </div>
      ))}
    </div>
  );
}

/** Thẻ trạng thái ngay dưới nút bấm: đang chạy tới đâu, và kết quả giữ nguyên sau khi xong. */
export function JobCard({ job, start }: { job: string; start: string }) {
  const busy = useApp((s) => s.busy[job]), done = useApp((s) => s.done[job]);
  const [, tick] = useState(0);
  useEffect(() => { if (!busy) return; const id = setInterval(() => tick((n) => n + 1), 1000); return () => clearInterval(id); }, [!!busy]);
  if (busy) return (
    <div className="jobcard run" role="status">
      <p><b>{busy.p == null && !busy.label ? start : busy.label}</b> {pct(busy)}</p>
      <DinoProgress p={busy.p} size={40} />
      <p className="hint">{tx`Đã chạy ${Math.round((Date.now() - (busy.since ?? Date.now())) / 1000)} giây${left(busy) && `, ${left(busy)}`}. Bạn vẫn dùng các thẻ khác bình thường.`}</p>
      <button onClick={() => call('cancel', job)}>{tx('Dừng')}</button>
    </div>
  );
  if (!done) return null;
  return (
    <div className={`jobcard ${done.ok ? 'ok' : 'bad'}`} role="status">
      <p><b>{done.ok ? tx('Xong') : tx('Chưa xong')}</b> <span className="muted">{tx`lúc ${new Date(done.at).toLocaleTimeString('vi', { hour: '2-digit', minute: '2-digit' })}`}</span></p>
      <p>{done.text}</p>
    </div>
  );
}
