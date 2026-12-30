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
export const untranslated = (src: Cue[], dst: DstCue[]) => { const has = new Set(dst.filter((d) => d.text.trim()).flatMap((d) => d.srcIds)); return src.filter((c) => !has.has(c.id)); };
