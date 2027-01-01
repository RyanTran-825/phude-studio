import { isDialogue, sentences } from './fit';
import { isSound } from './sound';
import { Cue, DstCue, newId } from './types';

/**
 * Dịch theo câu trọn vẹn chứ không theo dòng phụ đề, để bản dịch không gãy giữa câu.
 * lines: các dòng gửi đi dịch. take: nhận kết quả theo thứ tự, trả về các câu dịch vừa đủ mảnh.
 */
export function planTranslation(src: Cue[], targets: Cue[]) {
  // Dòng chỉ có tiếng động không gửi đi: không có gì để dịch mà vẫn tốn lượt
  const want = new Set(targets.filter((c) => !isSound(c.text)).map((c) => c.id));
  const units = sentences(src).filter((u) => u.some((c) => want.has(c.id)));
  const jobs = units.flatMap((u, i) => {
    const flat = u.map((c) => c.text.replace(/\s+/g, ' ').trim()).join(' ');
    return u.length === 1 && isDialogue(u[0].text) ? u[0].text.split('\n').map((text) => ({ i, text })) : [{ i, text: flat }];
  });
  const texts: (string | undefined)[] = jobs.map(() => undefined), raws: boolean[] = [], ids = units.map(() => newId());
  const linesOf: number[][] = units.map(() => []);
  jobs.forEach((j, k) => linesOf[j.i].push(k));
  const blank = new Set<number>();
  const plan = {
    lines: jobs.map((j) => j.text),
    /** Câu gốc của từng dòng; dòng thuộc câu có hai người nói thì để trống */
    cueOf: jobs.map((j) => (isDialogue(units[j.i][0].text) ? undefined : units[j.i][0])),
    /** Các câu gốc và số giây hiện trên màn hình của từng dòng */
    secs: jobs.map((j) => { const u = units[j.i], n = linesOf[j.i].length; return (u[u.length - 1].end - u[0].start) / 1000 / n; }), total: units.reduce((n, u) => n + u.length, 0),
    /** Số giây lặng ngay trước từng dòng, để biết chỗ chuyển cảnh */
    gaps: jobs.map((j, k) => (j.i && jobs[k - 1].i !== j.i ? Math.max(0, units[j.i][0].start - units[j.i - 1][units[j.i - 1].length - 1].end) / 1000 : 0)),
    /** Các câu gốc của từng dòng */
    unitOf: jobs.map((j) => units[j.i]),
    ready: [] as DstCue[], covered: new Set<string>(),
    /** Số câu gốc đã có kết quả nhưng trống */
    empty: 0,
    /** true: câu nào thiếu một dòng thì bỏ qua cả câu, giữ bản cũ */
    whole: false,
    /**
     * Nhận kết quả từ dòng at. rough: những dòng mới là bản nháp. Gọi lại cho cùng một dòng thì bản sau thay bản trước.
     * Trả về những câu vừa đủ dòng hoặc vừa đổi.
     */
    take(at: number, t: string[], rough: boolean[] = []): DstCue[] {
      const hit = new Set<number>(), out: DstCue[] = [];
      t.forEach((text, k) => { const j = jobs[at + k]; if (!j) return; texts[at + k] = text; raws[at + k] = !!rough[k]; hit.add(j.i); });
      for (const i of hit) {
        const u = units[i], mine = linesOf[i];
        if (mine.some((k) => texts[k] === undefined)) continue;
        const got = mine.map((k) => texts[k]!).filter(Boolean), old = plan.ready.findIndex((d) => d.id === ids[i]);
        const cue: DstCue | null = got.length && !(plan.whole && got.length < mine.length)
          ? { id: ids[i], start: u[0].start, end: u[u.length - 1].end, text: got.join('\n'), srcIds: u.map((c) => c.id), ...(mine.some((k) => raws[k]) ? { rough: true } : {}) } : null;
        if (!cue) { if (old < 0) blank.add(i); }
        else {
          blank.delete(i);
          const was = plan.ready[old];
          if (was && was.text === cue.text && !was.rough === !cue.rough) continue;
          if (old < 0) plan.ready.push(cue); else plan.ready[old] = cue;
          u.forEach((c) => plan.covered.add(c.id)); out.push(cue);
        }
      }
      plan.empty = [...blank].reduce((n, i) => n + units[i].length, 0);
      return out;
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
  return src.filter((c) => !has.has(c.id) && !isSound(c.text));
}
/** Câu gốc mà bản dịch còn nợ lượt trau chuốt. Câu người dùng đã tự sửa thì không tính. */
export function roughCues(src: Cue[], dst: DstCue[]): Cue[] {
  const mine = new Set(dst.filter((d) => d.mine).flatMap((d) => d.srcIds)), ids = new Set(dst.filter((d) => d.rough).flatMap((d) => d.srcIds).filter((id) => !mine.has(id)));
  return src.filter((c) => ids.has(c.id));
}
/** Gom đúng các câu còn nợ trau chuốt, kèm vài câu hai bên đã xong để AI hiểu mạch thoại (keep: chỉ đọc, không sửa). */
export function planPolish(src: Cue[], dst: DstCue[], around = 3) {
  const owe = new Set(roughCues(src, dst).map((c) => c.id)), units = sentences(src), need = units.map((u) => u.some((c) => owe.has(c.id)));
  const near = units.filter((_, i) => need.slice(Math.max(0, i - around), i + around + 1).some(Boolean)).flat();
  const plan = planTranslation(src, near);
  plan.whole = true;
  const drafts: string[] = [], keep: boolean[] = [];
  plan.unitOf.forEach((u, k) => {
    const ids = new Set(u.map((c) => c.id)), mine = dst.filter((d) => d.srcIds.some((id) => ids.has(id))).map((d) => d.text);
    const first = plan.unitOf.indexOf(u), n = plan.unitOf.filter((x) => x === u).length, lines = mine.join('\n').split('\n').map((t) => t.trim()).filter(Boolean);
    // Câu hai người nói mà bản nháp không còn đúng số dòng: để trống cho AI dịch lại từ gốc
    drafts.push(n === 1 ? lines.join(' ') : lines.length === n ? lines[k - first] : '');
    keep.push(!u.some((c) => owe.has(c.id)));
  });
  return { plan, drafts, keep, count: owe.size };
}
