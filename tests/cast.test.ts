import { describe, expect, it } from 'vitest';
import { absorb, answerOf, castText, charOf, findSeries, GROUP, joinChar, markSpeakers, newSeries, relOf, sayOf, setRel, mergeSeries, mergeTaste, packSeries, signOf, tasteOf, voiceRanges, staleCues, titleOf, unitsOf, unpackSeries, windowsOf } from '../src/core/cast';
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
  it('mẫu giọng: chỉ lấy câu không sát người khác, không quá dài', () => {
    const u = [[0, 3000], [3050, 6000], [8000, 11000], [12000, 16000], [18000, 18400]].map(([start, end], i) => ({ ids: ['' + i], start, end, text: 'x' }));
    expect(voiceRanges(u, (x) => x.ids[0] !== '1')).toEqual([[8000, 11000], [12000, 16000]]);
    expect(voiceRanges(u, (x) => x.ids[0] === '4')).toEqual([]);
  });
  it('học từ câu tự sửa, câu mới đè câu cũ', () => {
    const src = [cue('1', 0, 'Hi there.'), cue('2', 1000, 'Bye.')];
    const dst = [{ ...src[0], id: 'a', text: 'Ê,', srcIds: ['1'], mine: true }, { ...src[0], id: 'b', text: 'chào nha!', srcIds: ['1'] }, { ...src[1], id: 'c', text: 'Tạm biệt.', srcIds: ['2'] }];
    expect(tasteOf(src, dst)).toEqual([['Hi there.', 'Ê, chào nha!']]);
    expect(mergeTaste([['Hi there.', 'cũ'], ['A', 'B']], tasteOf(src, dst))).toEqual([['A', 'B'], ['Hi there.', 'Ê, chào nha!']]);
  });
  it('từ riêng và câu đùa đi vào bảng, không ghi đè', () => {
    let s = { ...base(), terms: [{ src: 'Magic Soup', vi: 'Canh thần' }] };
    const r = absorb(s, { terms: [{ src: 'magic soup', vi: 'Súp phép' }, { src: 'Big Oven', vi: 'Lò Bự' }] });
    expect(r.series.terms!.map((t) => t.vi)).toEqual(['Canh thần', 'Lò Bự']); expect(castText(r.series)).toContain('Magic Soup = Canh thần');
    const src = [cue('1', 0, 'Lettuce go!')]; expect(markSpeakers(src, s, unitsOf(src), { lines: [], jokes: [{ i: 0, why: 'chơi chữ' }] })[0].joke).toBe('chơi chữ');
  });
  it('xuất rồi nhập lại: đủ nhân vật, cặp, ảnh, giọng', () => {
    const s = base(); s.chars[0].img = 'data:image/jpeg;base64,AAAA'; s.chars[0].voice = 'data:audio/aac;base64,BBBB'; s.terms = [{ src: 'Soup', vi: 'Canh' }];
    const t = unpackSeries(packSeries(s));
    expect(t.id).not.toBe(s.id); expect(t.chars.map((c) => [c.name, c.img, c.voice])).toEqual(s.chars.map((c) => [c.name, c.img, c.voice]));
    expect(castText(t)).toBe(castText(s));
  });
  it('file lạ hoặc bị cài link ra mạng thì chặn', () => {
    expect(() => unpackSeries('{}')).toThrow(); expect(() => unpackSeries('abc')).toThrow();
    const s = base(); s.chars[0].img = 'https://evil.example/x.png'; s.chars[1].voice = 'https://evil.example/x.aac'; (s.chars[2] as any).name = { a: 1 };
    const t = unpackSeries(packSeries(s)); expect(JSON.stringify(t)).not.toContain('evil'); expect(t.chars[2].name).toBe('Chưa đặt tên');
  });
  it('gộp bảng: của mình thắng, chỉ thêm chỗ thiếu', () => {
    let mine = base(); mine = setRel(mine, id(mine, 'Tí'), id(mine, 'Thầy Ba'), { self: 'em' });
    const o = unpackSeries(packSeries(absorb(base(), { characters: [{ name: 'Bà Tư' }], pairs: [{ from: 'Tí', to: 'Bà Tư', self: 'cháu', call: 'bà' }] }).series));
    const m = mergeSeries(mine, o); expect(m.id).toBe(mine.id); expect(m.chars).toHaveLength(4);
    expect(relOf(m, id(m, 'Tí'), id(m, 'Thầy Ba'))!.self).toBe('em'); expect(relOf(m, id(m, 'Tí'), id(m, 'Bà Tư'))!.call).toBe('bà');
  });
  it('phim dài được chia khúc, không mất câu', () => {
    const u = unitsOf(Array.from({ length: 900 }, (_, i) => cue('c' + i, i * 4000, `Line ${i}.`))), w = windowsOf(u);
    expect(w.flat()).toHaveLength(900); w.forEach((x) => { expect(x.length).toBeLessThanOrEqual(220); expect(x[x.length - 1].end - x[0].start).toBeLessThanOrEqual(12 * 60e3); });
  });
});
