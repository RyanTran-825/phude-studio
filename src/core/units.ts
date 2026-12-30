import { isDialogue, sentences } from './fit';
import { Cue, DstCue, newId } from './types';

/**
 * Dịch theo câu trọn vẹn chứ không theo dòng phụ đề, để bản dịch không gãy giữa câu.
 * lines: các dòng gửi đi dịch. take: nhận kết quả theo thứ tự, trả về các câu dịch vừa đủ mảnh.
 */
export function planTranslation(src: Cue[], targets: Cue[]) {
  const want = new Set(targets.map((c) => c.id));
  const units = sentences(src).filter((u) => u.some((c) => want.has(c.id)));
  const jobs = units.flatMap((u, i) => {
    const flat = u.map((c) => c.text.replace(/\s+/g, ' ').trim()).join(' ');
    return u.length === 1 && isDialogue(u[0].text) ? u[0].text.split('\n').map((text) => ({ i, text })) : [{ i, text: flat }];
  });
  const parts = units.map(() => [] as string[]), left = units.map(() => 0);
  jobs.forEach((j) => left[j.i]++);
  const plan = {
    lines: jobs.map((j) => j.text),
    /** Câu gốc của từng dòng; dòng thuộc câu có hai người nói thì để trống */
    cueOf: jobs.map((j) => (isDialogue(units[j.i][0].text) ? undefined : units[j.i][0])),
    /** Các câu gốc và số giây hiện trên màn hình của từng dòng */
    secs: jobs.map((j) => { const u = units[j.i], n = jobs.filter((x) => x.i === j.i).length; return (u[u.length - 1].end - u[0].start) / 1000 / n; }), total: units.reduce((n, u) => n + u.length, 0),
    ready: [] as DstCue[], covered: new Set<string>(), empty: 0,
    take(at: number, t: string[]) {
      t.forEach((text, k) => {
        const j = jobs[at + k];
        if (!j) return;
        if (text) parts[j.i].push(text);
        if (--left[j.i]) return;
        const u = units[j.i];
        if (!parts[j.i].length) { plan.empty += u.length; return; }
        plan.ready.push({ id: newId(), start: u[0].start, end: u[u.length - 1].end, text: parts[j.i].join('\n'), srcIds: u.map((c) => c.id) });
        u.forEach((c) => plan.covered.add(c.id));
      });
    },
  };
  return plan;
}
const wordsOf = (t: string) => t.toLowerCase().normalize('NFC').match(/[\p{L}\p{M}\p{N}']+/gu) ?? [];
/**
 * Bản dịch thực ra vẫn là tiếng gốc: câu tiếng Việt từ 4 chữ trở lên mà không có dấu nào, hoặc trùng gần hết chữ với câu gốc.
 * Câu chỉ gồm tên riêng (chữ nào cũng viết hoa) thì được phép giữ nguyên.
 */
export function stillForeign(src: string, dst: string, to: string): boolean {
  const d = wordsOf(dst), raw = dst.match(/[\p{L}\p{M}']+/gu) ?? [];
  if (new Set(d).size < 3 || raw.every((w) => /^\p{Lu}/u.test(w))) return false;
  if (to === 'vi' && d.length >= 4 && !/[ăâđêôơưàáạảãằắặẳẵầấậẩẫèéẹẻẽềếệểễìíịỉĩòóọỏõồốộổỗờớợởỡùúụủũừứựửữỳýỵỷỹ]/i.test(dst.normalize('NFC'))) return true;
  const s = new Set(wordsOf(src));
  return d.length >= 3 && d.filter((w) => s.has(w)).length / d.length >= 0.8;
}
/** Câu gốc chưa có bản dịch, kể cả câu "dịch" ra vẫn là tiếng gốc. Câu người dùng tự sửa thì luôn coi là xong. */
export function untranslated(src: Cue[], dst: DstCue[], to = ''): Cue[] {
  const byId = new Map(src.map((c) => [c.id, c])), group = new Map<string, DstCue[]>(), has = new Set<string>();
  for (const d of dst) if (d.text.trim()) { const k = d.srcIds.join(); group.set(k, [...(group.get(k) ?? []), d]); }
  for (const g of group.values()) {
    const ids = g[0].srcIds;
    if (to && !g.some((d) => d.mine) && stillForeign(ids.map((id) => byId.get(id)?.text ?? '').join(' '), g.map((d) => d.text).join(' '), to)) continue;
    ids.forEach((id) => has.add(id));
  }
  return src.filter((c) => !has.has(c.id));
}
