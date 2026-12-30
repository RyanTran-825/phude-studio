import { describe, expect, it } from 'vitest';
import { absorb, answerOf, castText, charOf, findSeries, GROUP, joinChar, markSpeakers, newSeries, relOf, sayOf, setRel, signOf, staleCues, titleOf, unitsOf, windowsOf } from '../src/core/cast';
import type { Cue } from '../src/core/types';
const cue = (id: string, start: number, text: string): Cue => ({ id, start, end: start + 900, text });
const base = () => absorb(newSeries('Phim'), {
  characters: [{ name: 'Tí', gender: 'nam', about: 'học trò' }, { name: 'Thầy Ba', gender: 'nam' }, { name: 'Mận', gender: 'nữ' }],
  pairs: [{ from: 'Tí', to: 'Thầy Ba', self: 'con', call: 'thầy' }, { from: 'Tí', to: 'nhóm', self: 'tôi', call: 'mọi người' }],
}).series;
const id = (s: ReturnType<typeof base>, n: string) => s.chars.find((c) => c.name === n)!.id;

describe('bảng nhân vật', () => {
  it('đoán tên phim, các tập và các mùa về cùng một bảng', () => {
    expect(titleOf('D:\\Phim\\My Show (2007)\\Season 1\\My Show (2007) S01E24 - Tên tập.1080p.mkv')).toBe('My Show');
    expect(titleOf('/a/loạt phim/Mùa 1/Tập 2.mp4')).toBe('loạt phim');
    expect(titleOf('/a/My.Show.1x03.mkv')).toBe('My Show');
    expect(titleOf('D:\\Tải về\\Phim lẻ hay.mp4')).toBe('Phim lẻ hay');
    const s = newSeries(titleOf('D:\\x\\My Show S01E01.mkv'));
    expect(findSeries([s], 'E:\\khác\\My.Show.S02E09.mkv')).toBe(s);
    expect(findSeries([s], 'E:\\khác\\Other S02E09.mkv')).toBeUndefined();
  });
  it('AI cho một chiều thì tự có chiều ngược lại', () => {
    const s = base();
    expect(relOf(s, id(s, 'Thầy Ba'), id(s, 'Tí'))).toMatchObject({ self: 'thầy', call: 'con' });
    expect(relOf(s, id(s, 'Tí'), GROUP)).toMatchObject({ call: 'mọi người' });
  });
  it('AI không sửa thứ đã có, không thêm trùng tên khác của nhân vật', () => {
    let s = base(); s = { ...s, chars: s.chars.map((c) => (c.name === 'Tí' ? { ...c, alias: 'cu Tí, Tèo', about: 'của tôi' } : c)) };
    s = setRel(s, id(s, 'Tí'), id(s, 'Thầy Ba'), { self: 'em', call: 'thầy' });
    const r = absorb(s, { characters: [{ name: 'Tèo', about: 'khác', gender: 'nữ' }], pairs: [{ from: 'tí', to: 'thầy ba', self: 'tao', call: 'mày' }] });
    expect(r.added).toEqual([]); expect(r.series.chars).toHaveLength(3);
    expect(charOf(r.series, id(s, 'Tí'))).toMatchObject({ about: 'của tôi', gender: 'nam' });
    expect(relOf(r.series, id(s, 'Tí'), id(s, 'Thầy Ba'))!.self).toBe('em');
  });
  it('hai chiều sửa riêng: tôi - cậu và tôi - ông', () => {
    let s = base(); const a = id(s, 'Tí'), b = id(s, 'Mận');
    s = setRel(s, a, b, { self: 'tôi' }); s = setRel(s, a, b, { call: 'cậu' });
    expect(relOf(s, b, a)).toBeUndefined();
    s = setRel(s, b, a, { self: 'tôi' }); s = setRel(s, b, a, { call: 'ông' });
    expect(relOf(s, a, b)).toMatchObject({ self: 'tôi', call: 'cậu' }); expect(relOf(s, b, a)).toMatchObject({ self: 'tôi', call: 'ông' });
  });
  it('gợi ý chiều đáp hợp nghĩa', () => {
    expect(answerOf({ self: 'con', call: 'thầy' })).toEqual({ self: 'thầy', call: 'con' });
    expect(answerOf({ self: 'Tớ', call: 'cậu' })).toEqual({ self: 'Tớ', call: 'cậu' });
    expect(answerOf({ self: 'tôi', call: 'ông' })).toEqual({ self: 'ông', call: '' });
  });
  it('gộp nhân vật trùng: câu cũ và cặp cũ trỏ sang người mới', () => {
    let s = base(); const a = id(s, 'Mận'), b = id(s, 'Tí');
    s = setRel(s, a, id(s, 'Thầy Ba'), { self: 'em', call: 'thầy' });
    s = joinChar(s, a, b);
    expect(s.chars).toHaveLength(2); expect(charOf(s, a)!.name).toBe('Tí'); expect(charOf(s, a)!.alias).toBe('Mận');
    expect(relOf(s, a, id(s, 'Thầy Ba'))!.self).toBe('con');
    expect(s.rels.every((r) => r.from !== a && r.to !== a)).toBe(true);
  });
  it('ghi người nói, giữ câu tự chọn, tìm đúng câu xưng hô cũ', () => {
    let s = base(); const a = id(s, 'Tí'), b = id(s, 'Thầy Ba');
    let src: Cue[] = [cue('1', 0, 'Good morning, sir.'), cue('2', 1000, 'Sit down.'), { ...cue('3', 2000, 'Hello.'), who: b, to: a, whoSet: true }, cue('4', 3000, 'Who?')];
    src = markSpeakers(src, s, unitsOf(src), { lines: [{ i: 0, from: 'Tí', to: 'Thầy Ba' }, { i: 1, from: 'Thầy Ba', to: 'Tí' }, { i: 2, from: 'Mận', to: 'Tí' }] });
    expect(src.map((c) => [c.who, c.to])).toEqual([[a, b], [b, a], [b, a], ['?', '?']]);
    expect(sayOf(s, src[0])).toEqual({ who: 'Tí nói với Thầy Ba', say: 'xưng "con", gọi người nghe là "thầy"' });
    expect(sayOf(s, src[3])).toBeNull();
    src = src.map((c) => ({ ...c, said: signOf(s, c) }));
    const dst = src.map((c) => ({ ...c, id: 'd' + c.id, srcIds: [c.id], ...(c.id === '3' ? { mine: true } : {}) }));
    expect(staleCues(s, src, dst)).toEqual([]);
    s = setRel(s, a, b, { self: 'em' });
    expect(staleCues(s, src, dst).map((c) => c.id)).toEqual(['1']);
    expect(castText(s)).toContain('Tí nói với Thầy Ba: xưng "em", gọi người nghe là "thầy"');
  });
  it('phim dài được chia khúc, không mất câu', () => {
    const u = unitsOf(Array.from({ length: 900 }, (_, i) => cue('c' + i, i * 4000, `Line ${i}.`))), w = windowsOf(u);
    expect(w.flat()).toHaveLength(900); w.forEach((x) => { expect(x.length).toBeLessThanOrEqual(220); expect(x[x.length - 1].end - x[0].start).toBeLessThanOrEqual(12 * 60e3); });
  });
});
