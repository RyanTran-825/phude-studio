import { describe, expect, it } from 'vitest';
import { chatText, checkLines, count, fits, guide, newJob, nextBatch, parseReply, siblings, todo, toScan, View } from '../src/core/agent';
import { absorb, castText, markSpeakers, mergeMemo, newSeries, packSeries, unpackSeries } from '../src/core/cast';
import { inspect, worn } from '../src/core/lint';
import { Cue, DstCue } from '../src/core/types';

const cue = (i: number, text: string, gap = 0): Cue => ({ id: 's' + i, start: i * 2000 + gap, end: i * 2000 + gap + 1500, text });
const src = [cue(0, 'What are you doing here?'), cue(1, 'I came to see you.'), cue(2, '- Really?\n- Of course.'), cue(3, 'Let us get out of this place now.'), cue(4, 'Run as fast as you can!')];
const dst = (i: number, text: string, more: Partial<DstCue> = {}): DstCue => ({ ...src[i], id: 'd' + i, text, srcIds: ['s' + i], ...more });
const view = (d: DstCue[] = [], more: Partial<View> = {}): View => ({ src, dst: d, from: 'auto', to: 'vi', ...more });

describe('Giao việc cho AI bên ngoài', () => {
  it('đánh số từng dòng, câu hai người nói thành hai dòng', () => {
    const b = nextBatch(newJob(src), view(), 'translate');
    expect(b.lines.length).toBe(6); expect(b.left).toBe(0);
    expect(b.text).toContain('{"i":1,"goc":"What are you doing here?","s":1.5}'); expect(b.text).toContain('"i":4,"goc":"- Of course."');
  });
  it('chia nhóm, kèm mạch thoại hai bên và phần đã dịch', () => {
    const j = newJob(src), v = view([dst(0, 'Ủa, sao lại ở đây?')]), b = nextBatch(j, v, 'translate', 3);
    expect(b.lines).toEqual([1, 2, 3]); expect(b.left).toBe(2);
    expect(b.text).toContain('What are you doing here? => Ủa, sao lại ở đây?'); expect(b.text).toMatch(/Coming next[^]*Let us get out/);
  });
  it('câu người dùng tự sửa không bị đưa đi, trừ khi họ bảo dịch lại', () => {
    const v = view([dst(0, 'Câu của tôi', { mine: true }), dst(1, 'Đến gặp cậu đó.')]), j = newJob(src);
    expect(todo(j, v, 'review')).toEqual([1]);
    const r = checkLines(j, v, [{ i: 1, t: 'Đè lên này' }, { i: 2, t: 'Tới thăm cậu thôi.' }]);
    expect(r.ok).toEqual([[1, 'Tới thăm cậu thôi.']]); expect(r.notes.join()).toContain('the user edited them: 1');
    const w = { ...v, want: new Set(['s0']) }; expect(todo(j, w, 'translate')).toContain(0); expect(checkLines(j, w, [{ i: 1, t: 'Đè lên này' }]).ok.length).toBe(1);
    expect(count(v)).toMatchObject({ total: 5, missing: 3, own: 1 });
  });
  it('chặn số sai, câu còn tiếng gốc; nhắc câu quá dài', () => {
    const j = newJob(src), r = checkLines(j, view(), [{ i: 99, t: 'x' }, { i: 1, t: 'What are you doing here?' }, { i: 2, t: 'Tôi đã lặn lội đường xa tới tận đây chỉ để được gặp cậu một lần thôi đó' }, { i: 5, t: '' }, null, { t: 'a' }]);
    expect(r.ok.map((x) => x[0])).toEqual([1]); expect(r.notes.join('\n')).toMatch(/no such line: 99[^]*original language: 1[^]*2: quá dài/);
    expect(checkLines(j, view(), [{ i: 1, t: 'What are you doing here?' }], true).ok.length).toBe(1);
    expect(checkLines(j, view(), 'hỏng').ok).toEqual([]);
  });
  it('sửa phụ đề gốc thì số dòng cũ hết hiệu lực', () => { const j = newJob(src); expect(fits(j, src)).toBe(true); expect(fits(j, [...src.slice(0, 4), { ...src[4], text: 'Khác' }])).toBe(false); });
  it('lượt rà lại đi hết một vòng rồi dừng', () => {
    const d = src.map((c, i) => dst(i, i === 2 ? 'Thật hả?\nChứ sao.' : 'Câu dịch số ' + i)), j = newJob(src), v = view(d);
    let n = 0, text = '';
    for (let b = nextBatch(j, v, 'review', 4); b.lines.length; b = nextBatch(j, v, 'review', 4)) { n += b.lines.length; text += b.text; }
    expect(n).toBe(6); expect(text).toContain('"nhap":"Chứ sao."');
  });
});
describe('Máy tự soi lỗi', () => {
  const pair = { self: 'con', call: 'thầy' };
  it('bắt mùi dịch, sai xưng hô, sai từ riêng, quá dài', () => {
    expect(inspect('You can go.', 'Bạn có thể đi.')[0]).toContain('mùi dịch'); expect(inspect('a', 'Cậu ấy làm việc đó một cách nhanh chóng')[0]).toContain('một cách');
    expect(inspect('a', 'Tao không đi!', pair)[0]).toContain('"tao"'); expect(inspect('a', 'Con không đi, thầy ơi!', pair)).toEqual([]);
    expect(inspect('a', 'Tao không đi!', { ...pair, free: true })).toEqual([]); expect(inspect('a', 'Bực cả mình!', pair)).toEqual([]); expect(inspect('a', 'Mày đi đi', { self: 'tao', call: 'mày' })).toEqual([]);
    const terms = [{ src: 'Jawbreaker', vi: 'kẹo đá' }]; expect(inspect('Two jawbreaker, please', 'Cho hai viên kẹo', { terms })[0]).toContain('kẹo đá'); expect(inspect('A jawbreaker!', 'Kẹo đá kìa!', { terms })).toEqual([]);
    expect(inspect('a', 'Câu này dài lê thê đọc mãi không hết đâu nha bạn hiền', { secs: 1 })[0]).toContain('quá dài'); expect(inspect('a', 'Ủa, gì vậy?', { secs: 1 })).toEqual([]);
  });
  it('thấy thán từ mở đầu bị lặp', () => { expect(worn([...Array(5).fill('Ủa, gì vậy?'), 'Đi thôi.'])).toEqual([{ word: 'ủa', n: 5 }]); expect(worn(['Ủa, gì?', 'Trời, mệt.', 'Đi.'])).toEqual([]); });
});
describe('Nhắc lại lời dặn', () => {
  const r = { to: 'vi', toName: 'Tiếng Việt', tone: 'fun' as const, note: 'giữ tên món', taste: [['Hi', 'Ê cu']] as [string, string][] };
  it('nhóm nào cũng có lời nhắc, lâu lâu nhắc lại toàn bộ', () => {
    const j = newJob(src), t = Array.from({ length: 6 }, () => nextBatch(j, view(), 'translate', 60, 1, r).text);
    for (const x of ['hài, lầy', 'giữ tên món', 'Hi → Ê cu', 'NEXT STEP: call phude_save']) expect(t[0]).toContain(x);
    expect(t[0]).not.toContain('Lệch giọng:'); expect(t[5]).toContain('Lệch giọng:');
  });
  it('lượt trau chuốt kèm lỗi máy soi; câu hai người nói không mất nửa còn lại', () => {
    const d = [dst(0, 'Bạn đang làm gì ở đây?', { rough: true }), dst(2, 'Thật hả?\nChứ sao.', { rough: true }), dst(3, 'Câu của tôi', { rough: true, mine: true })], j = newJob(src), v = view(d), b = nextBatch(j, v, 'rough', 60, 1, r);
    expect(b.lines).toEqual([0, 2, 3]); expect(b.text).toContain('"soi":"mùi dịch'); expect(b.text).toContain('người viết hài');
    expect(siblings(j, v, [[3, 'Tất nhiên rồi.']])).toEqual([[2, 'Thật hả?']]);
  });
});
describe('Bộ nhớ của phim', () => {
  it('AI ghi nhân vật, người nói, ghi nhớ; tập sau đọc lại được', () => {
    const j = newJob(src), { scan, units } = toScan(j, { characters: [{ name: 'Ed', gender: 'nam' }, { name: 'Eddy' }, 'rác'], pairs: [{ from: 'Ed', to: 'Eddy', self: 'tao', call: 'mày' }], terms: [{ src: 'Jawbreaker', vi: 'kẹo đá' }], lines: [{ i: 2, from: 'Ed', to: 'Eddy' }, { i: 3, from: 'Ed', to: 'Eddy' }, { i: 77, from: 'Ed', to: 'Eddy' }] });
    const r = absorb(newSeries('Ed'), scan), s = { ...r.series, memo: mergeMemo([], ['Ed hay nói lạc đề', 'ed hay nói lạc đề!', ' ']) };
    expect(s.chars.length).toBe(2); expect(s.memo).toEqual(['Ed hay nói lạc đề']);
    const m = markSpeakers(src, s, units, scan); expect(m.filter((c) => c.who).map((c) => c.id)).toEqual(['s1']);
    const v = view([], { src: m, series: s }); expect(nextBatch(newJob(m), v, 'translate').text).toContain('"who":"Ed nói với Eddy"');
    const g = guide(v, { to: 'vi', toName: 'Tiếng Việt', tone: 'fun', note: 'phim hoạt hình' }); for (const x of ['Ed nói với Eddy: xưng "tao"', 'Jawbreaker = kẹo đá', 'Ed hay nói lạc đề', 'phim hoạt hình', 'hợp phim hài']) expect(g).toContain(x);
    expect(unpackSeries(packSeries(s)).memo).toEqual(s.memo); expect(castText({ ...newSeries('x'), memo: ['Giữ tên món'] })).toContain('Giữ tên món');
  });
});
describe('Khung chat trên web', () => {
  it('đọc được các kiểu trả lời hay gặp', () => {
    expect(parseReply('Đây nhé:\n```\n12|Ủa, sao lại ở đây?\n13 | 3 giờ rồi: đi thôi.\n```\nXong!')).toEqual([{ i: 12, t: 'Ủa, sao lại ở đây?' }, { i: 13, t: '3 giờ rồi: đi thôi.' }]);
    expect(parseReply('1. Chào.\n2) Đi.\n3.5 triệu đồng')).toEqual([{ i: 1, t: 'Chào.' }, { i: 2, t: 'Đi.' }]);
    expect(parseReply('[{"i":1,"t":"Chào \\"cậu\\""},{"i":2,"t":"Đi."}]').length).toBe(2);
    expect(parseReply('xin lỗi, tôi không làm được')).toEqual([]);
    expect(chatText('B', 'LUẬT', true)).toContain('LUẬT'); expect(chatText('B', 'LUẬT', false)).not.toContain('LUẬT');
  });
});
