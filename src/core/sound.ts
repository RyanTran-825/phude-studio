import { Cue, DstCue, newId } from './types';

/**
 * Dòng chỉ tả tiếng động hay nhạc, như "[pops]", "(door creaks)", "♪♪": không có lời để dịch, cũng không có ai nói.
 * Ngoặc tròn dài hoặc có dấu câu như lời thoại ("(I hate him.)") thì vẫn coi là lời nói.
 */
export function isSound(text: string): boolean {
  const t = text.trim();
  if (!t) return false;
  const rest = t.replace(/[\[【][^\]】]*[\]】]/g, '').replace(/[(（]([^)）]*)[)）]/g, (m, x: string) => (/[.?!,]/.test(x) || x.trim().split(/\s+/).length > 6 ? m : ''));
  return !/[\p{L}\p{N}]/u.test(rest) && (rest.length < t.length || /^[♪♫#\s\-–—*]+$/.test(t)) && !/^[\s\-–—.…?!]+$/.test(t);
}
export const speech = (src: Cue[]) => src.filter((c) => !isSound(c.text));
/** Giữ nguyên dòng tiếng động trong bản dịch: thêm những dòng chưa có, không đụng tới câu khác. */
export function withSounds(src: Cue[], dst: DstCue[]): DstCue[] {
  const has = new Set(dst.flatMap((d) => d.srcIds)), more = src.filter((c) => isSound(c.text) && !has.has(c.id)).map((c): DstCue => ({ id: newId(), start: c.start, end: c.end, text: c.text, srcIds: [c.id] }));
  return more.length ? [...dst, ...more].sort((a, b) => a.start - b.start) : dst;
}
