import { Project } from './types';
import { unheard } from './cast';
import { speech } from './sound';
import { roughCues, untranslated } from './units';

/**
 * Quy trình làm nhiều tập. Mỗi tập đi lần lượt qua các bước; bước lẻ là máy làm, bước chẵn là người dùng duyệt.
 * done: bước cao nhất đã qua. 0 là mới nạp.
 */
export const STEP = { source: 1, checkSource: 2, cast: 3, checkCast: 4, translate: 5, checkDst: 6, export: 7 } as const;
export type Step = 1 | 2 | 3 | 4 | 5 | 6 | 7;
export const LAST = 7;
export interface Item { path: string; name: string; file: string; srt: string | null; done: number; bad?: string; note: string; out?: string }
/** pause: những bước duyệt mà người dùng muốn dừng lại */
export interface Gates { pause: number[]; cast: boolean }

export const isHuman = (s: number) => s % 2 === 0;
/** Bước kế tiếp của một tập, bỏ qua các bước người dùng đã tắt. Xong hết thì trả về null. */
export function nextStep(i: Item, g: Gates): Step | null {
  for (let s = i.done + 1; s <= LAST; s++) {
    if (isHuman(s) && !g.pause.includes(s)) continue;
    if ((s === STEP.cast || s === STEP.checkCast) && !g.cast) continue;
    return s as Step;
  }
  return null;
}
/** Bước cả loạt đang đứng: bước thấp nhất trong các tập còn làm được. Tập lỗi không giữ chân các tập khác. */
export function stageOf(items: Item[], g: Gates): Step | null {
  const l = items.filter((i) => !i.bad).map((i) => nextStep(i, g)).filter((s): s is Step => s != null);
  return l.length ? (Math.min(...l) as Step) : null;
}
export const at = (items: Item[], s: number, g: Gates) => items.filter((i) => !i.bad && nextStep(i, g) === s);
/** Dự án đã có sẵn từ trước thì đang ở bước nào. */
export function resumeAt(p: Project, to: string, g: Gates): number {
  if (!p.src.length) return 0;
  if (p.dst.length && !untranslated(p.src, p.dst, to).length && !roughCues(p.src, p.dst).length) return STEP.translate;
  return g.cast && speech(p.src).length > 0 && !unheard(p.src).length ? STEP.cast : STEP.source;
}
/** Tên file không trùng nhau trong cùng thư mục lưu, dù các mùa đặt tên tập giống nhau. */
export function uniqueNames(paths: string[], taken: string[] = []): string[] {
  const used = new Set(taken.map((t) => t.toLowerCase()));
  return paths.map((p) => {
    const stem = p.replace(/^.*[\\/]/, '').replace(/\.\w+$/, '');
    let n = stem;
    for (let k = 2; used.has(n.toLowerCase()); k++) n = `${stem} (${k})`;
    used.add(n.toLowerCase());
    return n;
  });
}
