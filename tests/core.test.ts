import { describe, expect, it } from 'vitest';
import { parseSubtitles, toSrt, toBilingualSrt, parseTime } from '../src/core/srt';
import { fixOverlaps, linear, shift, twoPoint, activeAt } from '../src/core/timing';
import { breakLines, distribute, fitToSource, mergeNext, segment, sentences, splitDst, splitText, weight } from '../src/core/fit';
import { alignTranslation } from '../src/core/align';
import { guessSync } from '../src/core/sync';
import { byName, energyOf, placeParts } from '../src/core/parts';
import { cuesFromWords, dropLoops, tidyViet, Word } from '../src/core/words';
import { looksBroken, mergeHeard } from '../src/core/merge';
import { looksVietnamese, matchFolder, pickInner } from '../src/core/folder';
import { planTranslation, stillForeign, untranslated } from '../src/core/units';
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

describe('nhiều file phụ đề cho một video', () => {
  let seed = 11;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const DUR = 1320000, CUT = 662000; // 22 phút, tập 2 bắt đầu ở 11:02
  const truth: Cue[] = [];
  for (let t = 9000, i = 0; t < DUR - 20000; i++) {
    const d = 800 + rnd() * 2800;
    if (t + d > CUT - 15000 && t < CUT + 12000) { t = CUT + 12000; continue; }
    truth.push(cue('' + i, Math.round(t), Math.round(t + d))); t += d + 200 + rnd() * 5000;
  }
  const speech = (i: number) => activeAt(truth, i * 20).length > 0;
  // Tiếng nói không phủ hết câu, có nhạc nền và vài tiếng động ngoài lời thoại
  const energy = Array.from({ length: DUR / 20 }, (_, i) => 0.015 + 0.03 * rnd() + (speech(i) && rnd() < 0.7 ? 0.1 * rnd() : 0) + (Math.floor(i / 60) % 17 === 0 ? 0.08 * rnd() : 0));
  const one = truth.filter((c) => c.start < CUT), two = truth.filter((c) => c.start >= CUT);
  const reset = (l: Cue[], by: number) => l.map((c) => ({ ...c, start: c.start - by, end: c.end - by }));
  it('phần 2 đếm lại từ 0: đặt đúng chỗ theo tiếng nói', () => {
    const r = placeParts([{ name: 'a', cues: one }, { name: 'b', cues: reset(two, CUT) }], energy, 20, DUR);
    expect(r.map((p) => p.how)).toEqual(['keep', 'sound']);
    expect(Math.abs(r[1].cues[0].start - two[0].start)).toBeLessThan(150);
    expect(r[1].cues[0].part).toBe(1);
  });
  it('giờ đã nối tiếp thì giữ nguyên', () => {
    const r = placeParts([{ name: 'a', cues: one }, { name: 'b', cues: two }], energy, 20, DUR);
    expect(r[1].offset).toBe(0); expect(r[1].how).toBe('keep');
  });
  it('không có tiếng: chia đều video và báo chưa chắc', () => {
    const r = placeParts([{ name: 'a', cues: one }, { name: 'b', cues: reset(two, CUT) }], null, 20, DUR);
    expect(r[1].how).toBe('guess'); expect(r[1].offset).toBe(DUR / 2);
    const none = placeParts([{ name: 'a', cues: one }, { name: 'b', cues: reset(two, CUT) }], null, 20, 0);
    expect(none[1].cues[0].start).toBeGreaterThan(one[one.length - 1].end);
  });
  it('phụ đề không thuộc video này thì không nhận bừa', () => {
    const fake: Cue[] = []; for (let t = 3000, i = 0; t < 600000; i++) { const d = 800 + rnd() * 2800; fake.push(cue('f' + i, t, t + d)); t += d + 200 + rnd() * 5000; }
    expect(placeParts([{ name: 'a', cues: one }, { name: 'b', cues: fake }], energy, 20, DUR)[1].how).toBe('guess');
  });
  it('nối thêm vào phụ đề đang có, và dò bản dịch theo nhịp phụ đề gốc', () => {
    const r = placeParts([{ name: 'b', cues: reset(two, CUT) }], energy, 20, DUR, one);
    expect(Math.abs(r[0].cues[0].start - two[0].start)).toBeLessThan(150); expect(r[0].cues[0].part).toBe(1);
    const d = placeParts([{ name: '1', cues: one.slice(3) }, { name: '2', cues: reset(two.slice(1), CUT) }], energyOf(truth, 20), 20, DUR);
    expect(Math.abs(d[1].cues[0].start - two[1].start)).toBeLessThan(150);
  });
  it('xếp theo số trong tên file', () => {
    expect(byName([{ name: 'Phim CD10.srt' }, { name: 'phim cd2.srt' }, { name: 'Phim CD1.srt' }]).map((x) => x.name)).toEqual(['Phim CD1.srt', 'phim cd2.srt', 'Phim CD10.srt']);
  });
});

describe('phụ đề từ tiếng nói', () => {
  const say = (text: string, s = 0, per = 300, gap = 20, p = 0.99): Word[] => text.split(' ').map((t, i) => ({ t, s: s + i * per, e: s + (i + 1) * per - gap, p }));
  it('ngắt theo dấu câu và khoảng lặng, giờ không đè nhau', () => {
    const c = cuesFromWords([...say('We should leave before the storm arrives. He took the last train home yesterday.'), ...say('Stop right there!', 9000)], fit);
    expect(c.map((x) => x.text)).toEqual(['We should leave before the storm arrives.', 'He took the last train home yesterday.', 'Stop right there!']);
    c.slice(1).forEach((x, i) => expect(x.start).toBeGreaterThanOrEqual(c[i].end));
    expect(Math.abs(c[2].start - 9000)).toBeLessThan(150);
  });
  it('câu rất dài vẫn vừa hai dòng, đủ chữ', () => {
    const t = 'I told him that we could not keep going on like this anymore, but he still refused to listen to a single word I said and walked away into the night.';
    const c = cuesFromWords(say(t), fit);
    expect(c.map((x) => x.text).join(' ')).toBe(t);
    for (const x of c) { const l = breakLines(x.text, fit); expect(l.length).toBeLessThanOrEqual(2); expect(Math.max(...l.map(weight))).toBeLessThanOrEqual(fit.maxLine); }
  });
  it('đánh dấu từ nghe chưa rõ', () => {
    const w = say('Where is my pistol.'); w[3].p = 0.2;
    expect(cuesFromWords(w, fit)[0].unsure).toEqual(['pistol']);
    expect(cuesFromWords(say('Where is it.'), fit)[0].unsure).toBeUndefined();
  });
  it('tiếng Việt: hạ chữ hoa, chấm câu ở chỗ nghỉ dài', () => {
    const w = tidyViet([...say('MÌNH ĐI THÔI', 1000), ...say('TRỜI SẮP MƯA', 3500)], 900);
    expect(w.map((x) => x.t).join(' ')).toBe('Mình đi thôi. Trời sắp mưa.');
    w.slice(1).forEach((x, i) => expect(x.s).toBeGreaterThanOrEqual(w[i].e));
  });
  it('tiếng Nhật, Trung không chèn dấu cách', () => {
    const c = cuesFromWords([...'开放时间早上九点。'].map((t, i) => ({ t, s: i * 200, e: i * 200 + 190, p: 1, glue: true })), fit);
    expect(c.map((x) => x.text).join('')).toBe('开放时间早上九点。');
  });
  it('bỏ đoạn lặp vô tận nhưng giữ lặp tự nhiên', () => {
    expect(dropLoops(say('no '.repeat(40).trim())).length).toBeLessThanOrEqual(5);
    expect(dropLoops(say('go go go now')).length).toBe(4);
  });
});

describe('ghép hai lượt nghe', () => {
  const say = (text: string, s = 0, p = 0.95): Word[] => text.split(' ').map((t, i) => ({ t, s: s + i * 300, e: s + i * 300 + 280, p }));
  const txt = (w: Word[]) => w.map((x) => x.t).join(' ');
  it('lấy chữ bản kỹ, giờ bản nháp, đánh dấu chỗ khác nhau', () => {
    const w = mergeHeard(say('I will stay you here'), { s: 0, e: 2000, text: 'I will stab you here.' });
    expect(txt(w)).toBe('I will stab you here.');
    expect(w[2].s).toBe(600); expect(w[2].p).toBeLessThan(0.45); expect(w[3].p).toBe(1);
  });
  it('giữ lại câu mà bản kỹ bỏ sót', () => {
    const w = mergeHeard([...say('Where are you?'), ...say('Pull over your vehicle.', 3000), ...say('Yes sir.', 6000)], { s: 0, e: 8000, text: 'Where are you? Yes sir.' });
    expect(txt(w)).toBe('Where are you? Pull over your vehicle. Yes sir.');
  });
  it('chèn chữ bản nháp thiếu, giờ vẫn tăng dần', () => {
    const w = mergeHeard([...say('Hey babe.'), ...say('Come here now.', 4000)], { s: 0, e: 6000, text: 'Hey babe. I got lost out there. Come here now.' });
    expect(txt(w)).toBe('Hey babe. I got lost out there. Come here now.');
    w.slice(1).forEach((x, i) => expect(x.s).toBeGreaterThanOrEqual(w[i].s)); expect(w[7].s).toBe(4000);
  });
  it('không tin lời bịa ra từ nhạc', () => {
    expect(mergeHeard([], { s: 0, e: 9000, text: "I'm not going to be able to do that." })).toEqual([]);
  });
  it('nhận ra câu cụt và câu lặp', () => {
    expect(looksBroken("What? It's insane. I don't")).toBe(true);
    expect(looksBroken('Hold on a second. '.repeat(5))).toBe(true);
    expect(looksBroken('No, no, no, no. Where are you?')).toBe(false);
  });
});

describe('cả thư mục', () => {
  const f = (rel: string) => ({ rel, size: 10 });
  it('xếp tập theo số, bỏ file app tự xuất, nhận phụ đề cùng tên', () => {
    const r = matchFolder(['S1/Tập 10.mkv', 'S1/Tập 2.mkv', 'S1/Tập 2.en.srt', 'S1/Tập 2.phu-de.mkv', 'S1/Tập 10.vi.srt', 'S1/Tập 10.phude', 'poster.jpg'].map(f), 'English', 'vi');
    expect(r.map((x) => x.rel)).toEqual(['S1/Tập 2.mkv', 'S1/Tập 10.mkv']);
    expect(r[0]).toMatchObject({ srt: 'S1/Tập 2.en.srt', done: null, project: false });
    expect(r[1]).toMatchObject({ srt: null, done: 'S1/Tập 10.vi.srt', project: true });
  });
  it('chọn đúng phụ đề trong video', () => {
    const s = [{ text: true, lang: 'eng', title: 'Signs & Songs' }, { text: true, lang: 'spa' }, { text: true, lang: 'eng', title: 'Full' }];
    expect(pickInner(s, 'English')).toBe(s[2]);
    expect(pickInner([s[1]], 'English')).toBeNull();
    expect(pickInner([{ text: true }], 'English')).not.toBeNull();
    expect(pickInner([{ text: false, lang: 'eng' }], 'English')).toBeNull();
  });
  it('nhận ra phụ đề đã là tiếng Việt', () => {
    expect(looksVietnamese('Tôi không biết anh đang ở đâu nữa.')).toBe(true);
    expect(looksVietnamese('I have no idea where you are.')).toBe(false);
  });
  it('nhận ra câu dịch vẫn là tiếng gốc', () => {
    const yes = [['I know you.', 'I know you.'], ['Because you want it.', 'and things like that you are just not pure of heart']], no = [['Oh my God!', 'Trời ơi!'], ['Chowder! Mung Daal!', 'Chowder! Mung Daal!'], ['Go go go!', 'Go go go!'], ['Are you OK?', 'Ông ổn không?'], ['Sorry, Mung.', 'Xin lỗi, Mung.'], ['Hey man.', 'Ê ku'], ['Yes, sir.', 'OK sếp']];
    for (const [a, b] of yes) expect(stillForeign(a, b, 'vi'), b).toBe(true); for (const [a, b] of no) expect(stillForeign(a, b, 'vi'), b).toBe(false);
    expect(stillForeign('Where are you going now?', 'Wohin gehst du jetzt?', 'de')).toBe(false);
  });
  it('câu bị trả lại tiếng Anh, kể cả đã ngắt làm hai mảnh, được tính là còn thiếu', () => {
    const src = [cue('a', 0, 1000, 'Beat up your friends.'), cue('b', 1100, 2000, 'Two of them.')], d = (id: string, text: string, s: string, mine?: boolean) => ({ ...cue(id, 0, 500, text), srcIds: [s], ...(mine ? { mine } : {}) });
    expect(untranslated(src, [d('1', 'Beat up your friends illustrations', 'a'), d('2', 'and things like that', 'a'), d('3', 'Hai đứa lận.', 'b')], 'vi').map((c) => c.id)).toEqual(['a']);
    expect(untranslated(src, [d('1', 'Beat up your friends', 'a', true), d('3', 'Hai đứa lận.', 'b')], 'vi')).toEqual([]);
  });
  it('dịch dở thì chỉ gửi câu còn thiếu', () => {
    const src = [cue('a', 0, 1000, 'One.'), cue('b', 1100, 2000, 'Two.'), cue('c', 2100, 3000, 'Three.')];
    const p = planTranslation(src, src); p.take(0, ['Một.', 'Hai.']);
    expect(p.ready).toHaveLength(2);
    expect(planTranslation(src, untranslated(src, p.ready)).lines).toEqual(['Three.']);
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
