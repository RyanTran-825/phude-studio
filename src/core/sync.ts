import { Cue } from './types';

export interface SyncGuess { scale: number; offset: number; confidence: number }

/**
 * Đoán độ lệch bằng cách so nhịp "có tiếng nói" trong âm thanh với nhịp "có phụ đề".
 * energy: mức âm lượng trong dải giọng nói, mỗi phần tử ứng với stepMs.
 */
export function guessSync(energy: ArrayLike<number>, cues: Cue[], stepMs: number, maxOffsetMs = 60000): SyncGuess {
  const n = energy.length;
  if (n < 200 || cues.length < 5) throw new Error('Cần ít nhất 5 câu phụ đề và vài giây âm thanh để tự căn.');
  // Chuẩn hóa theo nền cục bộ (cửa sổ 30 giây) để nhạc to hay nhỏ không làm lệch kết quả
  const db = Float64Array.from({ length: n }, (_, i) => 20 * Math.log10(Math.max(1e-5, energy[i])));
  const pre = new Float64Array(n + 1), pre2 = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) { pre[i + 1] = pre[i] + db[i]; pre2[i + 1] = pre2[i] + db[i] * db[i]; }
  const w = Math.round(15000 / stepMs);
  const sig = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const a = Math.max(0, i - w), b = Math.min(n, i + w), k = b - a;
    const mean = (pre[b] - pre[a]) / k;
    const sd = Math.sqrt(Math.max(1, (pre2[b] - pre2[a]) / k - mean * mean));
    sig[i] = Math.max(-1.5, Math.min(1.5, (db[i] - mean) / sd));
  }
  const cum = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) cum[i + 1] = cum[i] + sig[i];
  const total = cum[n];
  const at = (x: number) => cum[Math.max(0, Math.min(n, Math.round(x)))];

  // Điểm = mức âm thanh trung bình bên trong câu trừ bên ngoài câu
  const score = (scale: number, offset: number) => {
    let inside = 0, len = 0;
    for (const c of cues) {
      const a = (c.start * scale + offset) / stepMs, b = (c.end * scale + offset) / stepMs;
      if (b <= 0 || a >= n) continue;
      inside += at(b) - at(a);
      len += Math.min(n, b) - Math.max(0, a);
    }
    const cover = len / Math.max(1, cues.reduce((s, c) => s + (c.end - c.start) / stepMs, 0));
    if (cover < 0.6 || len >= n) return -9;
    return (inside / len - (total - inside) / (n - len)) * cover;
  };
  const f = [23.976, 24, 25, 29.97, 30];
  const scales = [1, ...new Set([25 / 23.976, 23.976 / 25, 25 / 24, 24 / 25, f[3] / f[0], f[0] / f[3]])];
  let best = { scale: 1, offset: 0, s: -9 };
  const all: number[] = [];
  for (const scale of scales)
    for (let o = -maxOffsetMs; o <= maxOffsetMs; o += 100) {
      const s = score(scale, o) - (scale === 1 ? 0 : 0.03);
      all.push(s);
      if (s > best.s) best = { scale, offset: o, s };
    }
  const center = best.offset;
  for (let o = center - 120; o <= center + 120; o += 10) {
    const s = score(best.scale, o) - (best.scale === 1 ? 0 : 0.03);
    if (s > best.s) best = { ...best, offset: o, s };
  }
  const valid = all.filter((s) => s > -9);
  const mean = valid.reduce((a, b) => a + b, 0) / valid.length;
  const sd = Math.sqrt(valid.reduce((a, b) => a + (b - mean) ** 2, 0) / valid.length) || 1;
  const z = (best.s - mean) / sd;
  return { scale: best.scale, offset: best.offset, confidence: Math.max(0, Math.min(1, (z - 2.5) / 3.5)) };
}
