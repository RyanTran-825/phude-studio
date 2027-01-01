import { keep, pref } from './prefs';

/** Chuông báo tự tổng hợp nên không cần file âm thanh. done: xong việc. check: tới lượt người dùng xem lại. bad: có lỗi. */
type Kind = 'done' | 'check' | 'bad';
const NOTES: Record<Kind, [number, number][]> = { done: [[659, 0], [880, 0.16]], check: [[784, 0], [988, 0.18], [784, 0.42], [988, 0.6]], bad: [[330, 0], [247, 0.22]] };
let ctx: AudioContext | null = null;
export const chimeOn = () => pref('chime', '1') === '1';
export const setChime = (v: boolean) => { keep('chime', v ? '1' : '0'); if (v) chime('done'); };
export function chime(kind: Kind) {
  if (!chimeOn()) return;
  try {
    ctx ??= new AudioContext(); ctx.resume();
    for (const [f, at] of NOTES[kind]) {
      const o = ctx.createOscillator(), g = ctx.createGain(), t = ctx.currentTime + 0.03 + at;
      o.type = 'triangle'; o.frequency.value = f;
      g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(0.28, t + 0.015); g.gain.exponentialRampToValueAtTime(0.001, t + 0.5);
      o.connect(g).connect(ctx.destination); o.start(t); o.stop(t + 0.55);
    }
    (window as any).__chuong = [...((window as any).__chuong ?? []), kind];
  } catch { /* máy không có loa */ }
}
