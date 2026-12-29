import { Cue, Part } from './types';
import { locate } from './sync';

export interface PartFile { name: string; cues: Cue[] }
export interface PlacedPart extends Part { cues: Cue[]; offset: number }

/** Xếp theo số trong tên file: "CD2" sau "CD1", "part 10" sau "part 9". */
export const byName = <T extends { name: string }>(files: T[]): T[] =>
  [...files].sort((a, b) => a.name.localeCompare(b.name, 'vi', { numeric: true, sensitivity: 'base' }));

const lastEnd = (c: Cue[]) => Math.max(...c.map((x) => x.end));

/** Dựng "âm thanh" giả từ một phụ đề đã đúng giờ, để dò vị trí bản dịch theo phụ đề gốc. */
export function energyOf(cues: Cue[], stepMs: number): Float32Array {
  const e = new Float32Array(Math.ceil((lastEnd(cues) + 5000) / stepMs)).fill(0.01);
  for (const c of cues) e.fill(0.3, Math.floor(c.start / stepMs), Math.ceil(c.end / stepMs));
  return e;
}

/**
 * Đặt nhiều file phụ đề vào một video. after: các câu đã có sẵn, phần mới nối vào sau chúng.
 * - Giờ của file sau đã đếm tiếp file trước: giữ nguyên.
 * - Giờ đếm lại từ đầu: dò theo tiếng nói xem phần đó khớp vào đâu.
 * - Dò không chắc: đặt theo cách chia đều video, và đánh dấu để người dùng kiểm tra.
 */
export function placeParts(files: PartFile[], energy: ArrayLike<number> | null, stepMs: number, duration: number, after: Cue[] = []): PlacedPart[] {
  const out: PlacedPart[] = [];
  const total = files.length + (after.length ? 1 : 0);
  let end = after.length ? lastEnd(after) : 0;
  let rawEnd = after.length ? end : 0, prevOffset = 0;
  files.forEach((f, i) => {
    const cues = f.cues, first = cues[0].start, last = lastEnd(cues), nth = i + (after.length ? 1 : 0);
    let offset = 0, how: Part['how'] = 'keep';
    if (nth === 0) {
      const g = energy && locate(energy, cues, stepMs, Math.max(-60000, -first), 60000);
      if (g && g.confidence > 0.6 && Math.abs(g.offset) > 250) { offset = g.offset; how = 'sound'; }
    } else if (first >= rawEnd - 2000) offset = prevOffset;
    else {
      const min = end - first - 5000, max = duration ? duration - last + 5000 : -Infinity;
      const g = energy && locate(energy, cues, stepMs, min, max);
      if (g && g.confidence >= 0.5) { offset = g.offset; how = 'sound'; }
      else {
        how = 'guess';
        const even = duration * nth / total;
        // File đếm từ 0 thì mốc 0 của nó chính là chỗ phần đó bắt đầu trong video
        offset = even >= end - 5000 && even + last <= duration + 15000 ? Math.round(even) : end + 1000 - first;
      }
    }
    out.push({ name: f.name, how, offset, cues: cues.map((c) => ({ ...c, start: Math.max(0, c.start + offset), end: Math.max(1, c.end + offset), part: nth })) });
    end = Math.max(end, last + offset); rawEnd = last; prevOffset = offset;
  });
  return out;
}
