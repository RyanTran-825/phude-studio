import { describe, expect, it } from 'vitest';
import { at, Gates, Item, nextStep, resumeAt, stageOf, STEP, uniqueNames } from '../src/core/flow';
import { isSound, speech, withSounds } from '../src/core/sound';
import { planTranslation, untranslated } from '../src/core/units';
import { unheard, unitsOf } from '../src/core/cast';
import { Cue, DstCue, emptyProject } from '../src/core/types';

const cue = (i: number, text: string, more: Partial<Cue> = {}): Cue => ({ id: 's' + i, start: i * 2000, end: i * 2000 + 1500, text, ...more });
const src = [cue(0, 'Hi, Truffles.'), cue(1, '[pops]'), cue(2, '[door\ncreaks]'), cue(3, 'What is it?')];
const dst = (i: number, more: Partial<DstCue> = {}): DstCue => ({ ...src[i], id: 'd' + i, text: 'Câu dịch số ' + i, srcIds: ['s' + i], ...more });

describe('Dòng tiếng động', () => {
  it('nhận đúng, không nhầm với lời thoại', () => {
    for (const t of ['[pops]', '(door creaks)', '♪♪', '- [pops]\n- [bang]', '[chime] ♪', '【音楽】', '(upbeat music playing)']) expect(isSound(t), t).toBe(true);
    for (const t of ['[sniffs] I smell gum.', "(Truffles) 'Do I smell gum?'", '♪ Come on in ♪', '(I hate him.)', 'Hmm.', '...', '', '- What!\n- [gasps]', '[Mung]: Run!', '3']) expect(isSound(t), t).toBe(false);
  });
  it('không gửi đi dịch, không tính là thiếu, không hỏi ai nói', () => {
    expect(planTranslation(src, src).lines).toEqual(['Hi, Truffles.', 'What is it?']);
    expect(untranslated(src, [dst(0), dst(3)], 'vi')).toEqual([]); expect(unheard(src).length).toBe(2); expect(unitsOf(speech(src)).length).toBe(2);
  });
  it('muốn giữ thì chép nguyên, không chép hai lần', () => { const a = withSounds(src, [dst(0), dst(3)]); expect(a.map((d) => d.text)).toEqual(['Câu dịch số 0', '[pops]', '[door\ncreaks]', 'Câu dịch số 3']); expect(withSounds(src, a)).toBe(a); });
});
describe('Quy trình nhiều tập', () => {
  const g: Gates = { pause: [2, 4, 6], cast: true }, it1 = (done: number, bad?: string): Item => ({ path: 'p' + Math.random(), name: 'x', file: 'f', srt: null, done, bad, note: '' });
  it('đi đủ bước, bỏ bước đã tắt', () => {
    const walk = (q: Gates) => { const out: number[] = []; for (let d = 0, s; (s = nextStep(it1(d), q)); d = s) out.push(s); return out; };
    expect(walk(g)).toEqual([1, 2, 3, 4, 5, 6, 7]); expect(walk({ pause: [], cast: true })).toEqual([1, 3, 5, 7]); expect(walk({ pause: [2, 4, 6], cast: false })).toEqual([1, 2, 5, 6, 7]);
  });
  it('cả loạt chờ tập chậm nhất, tập lỗi không giữ chân', () => {
    expect(stageOf([it1(2), it1(1)], g)).toBe(2); expect(stageOf([it1(2), it1(0, 'lỗi')], g)).toBe(3); expect(stageOf([it1(7)], g)).toBe(null); expect(at([it1(2), it1(1), it1(1, 'lỗi')], 2, g).length).toBe(1);
  });
  it('dự án cũ thì làm tiếp đúng chỗ', () => {
    const p = { ...emptyProject(), src }; expect(resumeAt(p, 'vi', g)).toBe(STEP.source);
    expect(resumeAt({ ...p, src: src.map((c) => ({ ...c, who: 'a' })) }, 'vi', g)).toBe(STEP.cast); expect(resumeAt({ ...p, dst: [dst(0), dst(3)] }, 'vi', g)).toBe(STEP.translate);
    expect(resumeAt({ ...p, dst: [dst(0), dst(3, { rough: true })] }, 'vi', g)).toBe(STEP.source);
  });
  it('tên file không đè nhau', () => expect(uniqueNames(['C:\\a\\Tập 1.mkv', 'C:\\b\\tập 1.mkv', '/c/Tập 1.mp4'], ['Tập 2'])).toEqual(['Tập 1', 'tập 1 (2)', 'Tập 1 (3)']));
});
