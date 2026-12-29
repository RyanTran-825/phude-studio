import { Cue } from './types';

export interface SyncGuess { scale: number; offset: number; confidence: number }

/** Tổng dồn của âm lượng đã chuẩn hóa theo nền cục bộ (cửa sổ 30 giây), để nhạc to hay nhỏ không làm lệch kết quả. */
function loudness(energy: ArrayLike<number>, stepMs: number): Float64Array {
  const n = energy.length;
  const db = Float64Array.from({ length: n }, (_, i) => 20 * Math.log10(Math.max(1e-5, energy[i])));
  const pre = new Float64Array(n + 1), pre2 = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) { pre[i + 1] = pre[i] + db[i]; pre2[i + 1] = pre2[i] + db[i] * db[i]; }
  const w = Math.round(15000 / stepMs), cum = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) {
    const a = Math.max(0, i - w), b = Math.min(n, i + w), k = b - a;
    const mean = (pre[b] - pre[a]) / k, sd = Math.sqrt(Math.max(1, (pre2[b] - pre2[a]) / k - mean * mean));
    cum[i + 1] = cum[i] + Math.max(-1.5, Math.min(1.5, (db[i] - mean) / sd));
  }
  return cum;
}

/**
 * Tìm chỗ một đoạn phụ đề khớp vào âm thanh, trong khoảng dời [min, max].
 * Chỉ so bên trong đoạn mà phụ đề phủ tới, nên dùng được cho từng phần của phim dài.
 */
export function locate(energy: ArrayLike<number>, cues: Cue[], stepMs: number, min: number, max: number): { offset: number; confidence: number } | null {
  const n = energy.length;
  if (cues.length < 4 || max < min || n < 200) return null;
  const cum = loudness(energy, stepMs);
  const at = (t: number) => cum[Math.max(0, Math.min(n, Math.round(t / stepMs)))];
  const first = cues[0].start, last = Math.max(...cues.map((c) => c.end)), pad = 1500;
  const len = cues.reduce((s, c) => s + c.end - c.start, 0), span = last - first + pad * 2, rest = Math.max(1000, span - len);
  const score = (o: number) => {
    let inside = 0;
    for (const c of cues) inside += at(c.end + o) - at(c.start + o);
    const whole = at(last + pad + o) - at(first - pad + o);
    return (inside / len - (whole - inside) / rest) * stepMs;
  };
  const scan = (a: number, b: number) => { const l: [number, number][] = []; for (let o = a; o <= b; o += 100) l.push([o, score(o)]); return l; };
  const pts = scan(min, max);
  let best = pts.reduce((a, b) => (b[1] > a[1] ? b : a));
  // Mức "khớp ngẫu nhiên" lấy trên cả video, vì khoảng cho phép có thể quá hẹp để so sánh
  const wide = scan(Math.min(min, -first), Math.max(max, n * stepMs - last));
  const mean = wide.reduce((s, p) => s + p[1], 0) / wide.length;
  const sd = Math.sqrt(wide.reduce((s, p) => s + (p[1] - mean) ** 2, 0) / wide.length) || 1;
  // Đỉnh phải vượt hẳn mọi chỗ khác thì mới tin
  const rival = Math.max(mean, ...pts.filter((p) => Math.abs(p[0] - best[0]) > 1500).map((p) => p[1]));
  const lead = (best[1] - rival) / sd, z = (best[1] - mean) / sd;
  for (let o = best[0] - 90; o <= best[0] + 90; o += 10) { const s = score(o); if (s > best[1]) best = [o, s]; }
  return { offset: best[0], confidence: Math.max(0, Math.min(1, Math.min((z - 2) / 2.5, lead / 1.2))) };
}

/**
 * Đoán độ lệch bằng cách so nhịp "có tiếng nói" trong âm thanh với nhịp "có phụ đề".
 * energy: mức âm lượng trong dải giọng nói, mỗi phần tử ứng với stepMs.
 */
export function guessSync(energy: ArrayLike<number>, cues: Cue[], stepMs: number, maxOffsetMs = 60000): SyncGuess {
  const n = energy.length;
  if (n < 200 || cues.length < 5) throw new Error('Cần ít nhất 5 câu phụ đề và vài giây âm thanh để tự căn.');
  const cum = loudness(energy, stepMs);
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
