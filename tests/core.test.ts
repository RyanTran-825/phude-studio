import { describe, expect, it } from 'vitest';
import { parseSubtitles, toSrt, toBilingualSrt, parseTime } from '../src/core/srt';
import { fixOverlaps, linear, shift, twoPoint, activeAt } from '../src/core/timing';
import { breakLines, distribute, fitToSource, mergeNext, segment, sentences, splitDst, splitText, weight } from '../src/core/fit';
import { alignTranslation } from '../src/core/align';
import { guessSync } from '../src/core/sync';
import { clipKey, dubUnits, duckGain, scheduleDub } from '../src/core/dub';
import { Cue, defaultDub, defaultFit, DstCue } from '../src/core/types';

const cue = (id: string, start: number, end: number, text = 'câu ' + id): Cue => ({ id, start, end, text });
const fit = defaultFit();

describe('srt', () => {
  it('đọc file lộn xộn: BOM, CRLF, thiếu dòng trống, thẻ định dạng', () => {
    const c = parseSubtitles('\uFEFF1\r\n00:00:01,000 --> 00:00:02,500\r\n<i>Xin chào</i>\r\n2\r\n00:00:03.000 --> 00:00:04,000 X1:1\r\n{\\an8}Dòng một\r\nDòng hai\r\n\r\n');
    expect(c.map((x) => [x.start, x.end, x.text])).toEqual([[1000, 2500, 'Xin chào'], [3000, 4000, 'Dòng một\nDòng hai']]);
  });
  it('giữ câu có nội dung là số và dấu < thường', () => {
    const c = parseSubtitles('1\n00:00:01,000 --> 00:00:02,000\n1984\n\n2\n00:00:03,000 --> 00:00:04,000\na < b và 3 > 2\n');
    expect(c.map((x) => x.text)).toEqual(['1984', 'a < b và 3 > 2']);
  });
  it('đọc VTT và ASS', () => {
    expect(parseSubtitles('WEBVTT\n\n00:01.000 --> 00:02.000 align:start\nHi\n')[0]).toMatchObject({ start: 1000, end: 2000, text: 'Hi' });
    const ass = '[Script Info]\n[Events]\nFormat: Layer, Start, End, Style, Text\nDialogue: 0,0:00:01.50,0:00:02.00,Default,{\\b1}A, b\\Nc';
    expect(parseSubtitles(ass)[0]).toMatchObject({ start: 1500, end: 2000, text: 'A, b\nc' });
  });
  it('ghi rồi đọc lại không đổi', () => {
    const a = [cue('1', 3723004, 3724005)];
    expect(parseSubtitles(toSrt(a))[0]).toMatchObject({ start: 3723004, end: 3724005 });
    expect(parseTime('abc')).toBeNull();
  });
  it('song ngữ không mất phần nào', () => {
    const s = parseSubtitles(toBilingualSrt([cue('a', 0, 2000, 'S')], [cue('b', 0, 1000, 'D1'), cue('c', 1000, 2000, 'D2')], false));
    expect(s.map((x) => x.text)).toEqual(['D1\nS', 'D2\nS']);
  });
});

describe('căn giờ', () => {
  it('dời, và không cho âm', () => {
    expect(shift([cue('a', 500, 1500)], -1000)[0]).toMatchObject({ start: 0, end: 500 });
  });
  it('hai mốc sửa lệch tăng dần', () => {
    const { scale, offset } = twoPoint(10000, 12000, 110000, 116000);
    const r = linear([cue('a', 10000, 11000), cue('b', 110000, 111000)], scale, offset);
    expect(r.map((c) => c.start)).toEqual([12000, 116000]);
    expect(() => twoPoint(0, 0, 100, 100)).toThrow();
  });
  it('gỡ đè nhau, bỏ qua câu chỉ chạm mép', () => {
    const r = fixOverlaps([cue('a', 0, 1000), cue('b', 1000, 3000), cue('c', 2000, 4000)]);
    expect(r.fixed).toBe(1);
    expect(r.cues[0].end).toBe(1000);
    expect(r.cues[1].end).toBeLessThan(2000);
  });
  it('activeAt', () => {
    expect(activeAt([cue('a', 0, 10), cue('b', 5, 15), cue('c', 20, 30)], 7).map((c) => c.id)).toEqual(['a', 'b']);
  });
});

describe('ngắt câu', () => {
  const long = 'Tôi đã nói với anh ấy rằng chúng ta không thể tiếp tục như thế này được nữa, nhưng anh ấy vẫn không chịu nghe lời tôi nói và bỏ đi trong đêm.';
  it('ngắt tại dấu phẩy, không mất chữ', () => {
    const p = splitText(long, 2);
    expect(p[0].endsWith(',')).toBe(true);
    expect(p.join(' ')).toBe(long);
  });
  it('câu dài được ngắt, mỗi lần hiện vừa 2 dòng, không mất chữ', () => {
    const p = segment(long, [cue('a', 0, 9000)], fit);
    expect(p.length).toBeGreaterThan(1);
    expect(p.join(' ')).toBe(long);
    for (const x of p) { const l = breakLines(x, fit); expect(l.length).toBeLessThanOrEqual(2); expect(Math.max(...l.map(weight))).toBeLessThanOrEqual(fit.maxLine); }
    expect(segment('ngắn', [cue('a', 0, 900)], fit)).toEqual(['ngắn']);
  });
  it('câu bị cắt giữa "đến | nửa đêm" được ghép rồi ngắt lại ở dấu phẩy', () => {
    const src = [cue('a', 0, 2500, "We're going to my house for the party, until"), cue('b', 2550, 5000, "midnight, we'll eat cake.")];
    expect(sentences(src).length).toBe(1);
    const old: DstCue[] = [{ ...cue('1', 0, 2500, 'Chúng ta sẽ đến nhà tớ dự tiệc, đến'), srcIds: ['a'] }, { ...cue('2', 2550, 5000, 'nửa đêm, chúng ta sẽ ăn bánh.'), srcIds: ['b'] }];
    const r = fitToSource(src, old, fit);
    expect(r.every((c) => /[,.]$/.test(c.text))).toBe(true);
    expect(r.map((c) => c.text).join(' ')).toBe('Chúng ta sẽ đến nhà tớ dự tiệc, đến nửa đêm, chúng ta sẽ ăn bánh.');
    expect(r[0].start).toBe(0); expect(r[r.length - 1].end).toBeGreaterThanOrEqual(5000);
    expect(fitToSource(src, r, fit).map((c) => c.text)).toEqual(r.map((c) => c.text));
  });
  it('ghép câu: dừng ở dấu chấm, khoảng nghỉ dài, thoại nhiều người, tiếng động', () => {
    const n = (...t: [number, number, string][]) => sentences(t.map(([a, b, x], i) => cue('' + i, a, b, x))).map((u) => u.length);
    expect(n([0, 1000, 'Hello.'], [1000, 2000, 'I was going'], [2000, 3000, 'to the store.'])).toEqual([1, 2]);
    expect(n([0, 1000, 'I was going'], [5000, 6000, 'to the store.'])).toEqual([1, 1]);
    expect(n([0, 1000, 'and then'], [1000, 2000, '- Hi.\n- Hello.'], [2000, 3000, '[door slams]'], [3000, 4000, 'Go.'])).toEqual([1, 1, 1, 1]);
    expect(n([0, 1000, 'I thought...'], [1000, 2000, 'you left.'], [2000, 3000, 'Wait...'], [3000, 4000, 'No.'])).toEqual([2, 1, 1]);
  });
  it('phụ đề không dấu câu không bị dồn thành một khối', () => {
    const u = sentences(Array.from({ length: 60 }, (_, i) => cue('' + i, i * 2000, i * 2000 + 2000, 'so we go there now ok')));
    expect(Math.max(...u.map((x) => x.length))).toBeLessThanOrEqual(3);
  });
  it('xuống dòng không tách cụm dính nhau', () => {
    const l = breakLines('Tớ nghĩ là bọn mình nên về nhà trước khi trời tối hẳn', fit);
    expect(l.length).toBe(2);
    expect(/(là|nên|trước|khi)$/.test(l[0])).toBe(false);
    expect(breakLines('- Đi chưa?\n- Rồi.', fit)).toEqual(['- Đi chưa?', '- Rồi.']);
  });
  it('không đụng tới câu người dùng đã tự ngắt', () => {
    const src = [cue('a', 0, 4000, 'x y.')];
    const r = fitToSource(src, splitDst([{ ...cue('1', 0, 4000, 'Một hai ba bốn năm.'), srcIds: ['a'] }], '1', 7), fit);
    expect(r.map((c) => c.text)).toEqual(['Một hai', 'ba bốn năm.']);
  });
  it('tiếng Trung không có dấu cách', () => {
    expect(splitText('我告诉他我们不能再这样下去了，但是他不听', 2).join('')).toBe('我告诉他我们不能再这样下去了，但是他不听');
  });
  it('chia giờ kín khoảng', () => {
    const t = distribute(1000, 5000, ['aaaa', 'aaaaaaaaaaaa']);
    expect(t).toEqual([[1000, 2000], [2000, 5000]]);
  });
  it('ngắt tại con trỏ rồi gộp lại về như cũ', () => {
    const d: DstCue[] = [{ ...cue('x', 0, 4000, 'một hai ba bốn'), srcIds: ['s'] }];
    const s = splitDst(d, 'x', 7);
    expect(s.map((c) => c.text)).toEqual(['một hai', 'ba bốn']);
    expect(s[0].end).toBe(s[1].start);
    expect(s[1].srcIds).toEqual(['s']);
    expect(mergeNext(s, 'x')[0]).toMatchObject({ start: 0, end: 4000, text: 'một hai ba bốn', srcIds: ['s'] });
  });
  it('căn theo gốc: mượn khoảng trống nhưng không đè câu sau, tôn trọng câu đã khóa', () => {
    const src = [cue('a', 0, 1000), cue('b', 1500, 2500), cue('c', 9000, 9500)];
    const dst: DstCue[] = [
      { ...cue('1', 0, 1, 'xxxxx '.repeat(10).trim()), srcIds: ['a'] },
      { ...cue('2', 0, 1, 'xxxxx '.repeat(10).trim()), srcIds: ['b'] },
      { ...cue('3', 7, 8, 'khóa'), srcIds: ['c'], locked: true },
    ];
    const r = fitToSource(src, dst, fit);
    const by = (id: string) => r.find((c) => c.id === id)!;
    expect(by('1')).toMatchObject({ start: 0, end: 1460 });
    expect(by('2').end).toBe(2500 + fit.maxExtend);
    expect(by('3')).toMatchObject({ start: 7, end: 8 });
  });
});

describe('ghép bản dịch', () => {
  const src = Array.from({ length: 200 }, (_, i) => cue('s' + i, i * 3000, i * 3000 + 2000, 'word '.repeat(3 + (i * 7) % 9).trim()));
  it('1-1 lấy giờ gốc dù bản dịch lệch giờ', () => {
    const r = alignTranslation(src, src.map((c) => ({ text: c.text, start: c.start + 5000, end: c.end + 5000 })), fit);
    expect(r.oneToOne).toBe(true);
    expect(r.dst[10].start).toBe(src[10].start);
  });
  it('bản dịch tách một câu làm hai và thiếu một câu', () => {
    const inc = src.map((c) => ({ text: c.text, start: c.start, end: c.end }));
    inc.splice(50, 1, { text: 'word word', start: 150000, end: 151000 }, { text: 'word word word', start: 151000, end: 152000 });
    inc.splice(120, 1);
    inc.splice(20, 1);
    const r = alignTranslation(src, inc, fit);
    expect(r.untranslated).toBe(2);
    expect(r.dst.filter((d) => d.srcIds[0] === 's50').map((d) => d.text).join(' ')).toBe('word word word word word');
    expect(r.dst.find((d) => d.srcIds[0] === 's199')!.start).toBe(src[199].start);
  });
  it('văn bản không có giờ, gộp hai câu', () => {
    const inc = src.map((c) => ({ text: c.text }));
    inc.splice(30, 2, { text: src[30].text + ' ' + src[31].text });
    const r = alignTranslation(src, inc, fit);
    expect(r.dst[r.dst.length - 1].srcIds).toEqual(['s199']);
    expect(r.dst.some((d) => d.srcIds.length === 2)).toBe(true);
  });
  it('phim dài 2000 câu vẫn nhanh', () => {
    const big = Array.from({ length: 2000 }, (_, i) => cue('b' + i, i * 3000, i * 3000 + 2000));
    const t = Date.now();
    alignTranslation(big, big.slice(1).map((c) => ({ text: c.text, start: c.start, end: c.end })), fit);
    expect(Date.now() - t).toBeLessThan(3000);
  });
});

describe('tự căn theo âm thanh', () => {
  let seed = 7;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const truth: Cue[] = [];
  for (let t = 5000, i = 0; t < 600000; i++) { const d = 800 + rnd() * 3000; truth.push(cue('' + i, t, t + d)); t += d + 300 + rnd() * 5000; }
  const energy = Array.from({ length: 600000 / 20 }, (_, i) => 0.02 * (1 + rnd()) + (activeAt(truth, i * 20).length ? 0.08 * rnd() : 0));
  it('tìm ra lệch cố định', () => {
    const g = guessSync(energy, shift(truth, 7300), 20);
    expect(g.scale).toBe(1);
    expect(Math.abs(g.offset + 7300)).toBeLessThan(120);
    expect(g.confidence).toBeGreaterThan(0.5);
  });
  it('tìm ra lệch do khác fps', () => {
    const k = 23.976 / 25;
    const g = guessSync(energy, linear(truth, k, 1000), 20);
    expect(g.scale).toBeCloseTo(25 / 23.976, 4);
  });
  it('phụ đề không liên quan thì độ tin thấp', () => {
    const other: Cue[] = []; for (let t = 1000, i = 0; t < 590000; i++) { const d = 800 + rnd() * 3000; other.push(cue('' + i, t, t + d)); t += d + 300 + rnd() * 5000; }
    expect(guessSync(energy, other, 20).confidence).toBeLessThan(0.5);
  });
});

describe('thuyết minh', () => {
  const s = defaultDub();
  const dst: DstCue[] = [
    { ...cue('1', 0, 1000, 'nửa đầu'), srcIds: ['a'] }, { ...cue('2', 1000, 2000, 'nửa sau'), srcIds: ['a'] },
    { ...cue('3', 2000, 3000, 'câu kế'), srcIds: ['b'] }, { ...cue('4', 9000, 9500, '♪'), srcIds: ['c'] },
  ];
  it('đọc liền câu bị ngắt, bỏ ký hiệu nhạc', () => {
    expect(dubUnits([], dst, s).map((u) => u.text)).toEqual(['nửa đầu nửa sau', 'câu kế']);
    expect(dubUnits([], dst, { ...s, joinSplit: false }).length).toBe(3);
  });
  it('tăng tốc có giới hạn và không chồng giọng', () => {
    const u = dubUnits([], dst, s);
    const clips = Object.fromEntries(u.map((x) => [clipKey(x, s), { key: '', file: '', duration: 5000 }]));
    const r = scheduleDub(u, clips, s);
    expect(r[0].rate).toBe(1.6);
    expect(r[1].start).toBeGreaterThan(r[0].end);
    expect(r[1].late).toBeGreaterThan(0);
  });
  it('hạ tiếng gốc khi đọc', () => {
    expect(duckGain([{ start: 1000, end: 2000 }], 1500, s)).toBeCloseTo(0.2);
    expect(duckGain([{ start: 1000, end: 2000 }], 5000, s)).toBe(1);
  });
});
