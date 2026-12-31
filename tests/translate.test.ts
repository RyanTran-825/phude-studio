import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
vi.mock('../electron/ff', () => ({ Cancelled: class Cancelled extends Error {} }));
import { translate } from '../electron/translate';
import { forgetSpent, untilReset } from '../electron/gemini';
import { chunkEnds } from '../src/core/chunk';
import { planPolish, planTranslation, roughCues } from '../src/core/units';

const req = { engine: 'gemini' as const, from: 'en', to: 'vi', toName: 'Tiếng Việt', lines: Array.from({ length: 65 }, (_, i) => `Line ${i}.`), model: 'gemini-3.7-flash' };
/** state(model, lần gọi) trả mã lỗi hoặc 200 */
function fake(state: (m: string, n: number) => number) {
  const calls: string[] = [];
  globalThis.fetch = (async (url: any, init: any) => {
    const m = /models\/(.+):/.exec(String(url))![1]; calls.push(m);
    const code = state(m, calls.length);
    if (code !== 200) return new Response(JSON.stringify({ error: { message: 'high demand' } }), { status: code });
    const items = JSON.parse(JSON.parse(init.body).contents[0].parts[0].text.split('Dữ liệu cần dịch:\n')[1]);
    return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify(items.map((x: any) => ({ i: x.i, t: 'Dịch ' + x.i }))) }] } }] }));
  }) as any;
  return calls;
}
const go = (signal = new AbortController().signal, more: object = { onBusy: 'switch' }) => {
  const got: string[] = [], status: string[] = [], rough: boolean[] = [];
  const p = translate({ ...req, ...more }, 'k', signal, (at, t, r) => t.forEach((x, i) => { got[at + i] = x; rough[at + i] = !!r?.[i]; }), (s) => status.push(s)).then((note) => ({ note }), (e) => ({ e }));
  return { got, status, rough, p: p as Promise<{ note?: string; e?: Error }> };
};
describe('Gemini quá tải', () => {
  const real = globalThis.fetch;
  beforeEach(() => { vi.useFakeTimers(); forgetSpent(); }); afterEach(() => { vi.useRealTimers(); globalThis.fetch = real; });
  it('model bận thì chuyển model khác, đủ câu, có báo', async () => {
    const calls = fake((m) => (m === 'gemini-3.7-flash' ? 503 : 200)), r = go();
    await vi.runAllTimersAsync(); const x = await r.p;
    expect(r.got).toHaveLength(65); expect(r.got[64]).toBe('Dịch 64');
    expect(x.note).toContain('gemini-3.6-flash');
    expect(calls.filter((m) => m === 'gemini-3.7-flash')).toHaveLength(1);
  });
  it('tất cả bận một lúc rồi hết: tự chờ và dịch tiếp', async () => {
    const t0 = Date.now(); fake(() => (Date.now() - t0 < 60000 ? 503 : 200)); const r = go();
    await vi.runAllTimersAsync(); await r.p;
    expect(r.got).toHaveLength(65); expect(r.status.some((s) => s.includes('tự thử lại sau'))).toBe(true);
  });
  it('bận mãi: báo rõ, giữ phần đã dịch', async () => {
    fake((_, n) => (n === 1 ? 200 : 503)); const r = go(undefined, { lines: Array.from({ length: 200 }, (_, i) => `Line ${i}.`) });
    await vi.runAllTimersAsync(); const x = await r.p;
    expect(r.got).toHaveLength(100); expect(x.e!.message).toContain('quá tải');
  });
  it('trau chuốt: dùng bản đã sửa, thiếu câu nào giữ bản nháp; hỏng thì vẫn giao bản nháp', async () => {
    const real = (body: any) => body.contents[0].parts[0].text as string;
    const make = (fail: boolean) => { const seen: string[] = []; globalThis.fetch = (async (_u: any, init: any) => {
      const t = real(JSON.parse(init.body)); seen.push(t);
      if (t.includes('Bản nháp:\n')) { if (fail) return new Response('{}', { status: 503 }); const it = JSON.parse(t.split('Bản nháp:\n')[1]); return Response.json({ candidates: [{ content: { parts: [{ text: JSON.stringify(it.slice(1).map((x: any) => ({ i: x.i, t: 'Hay ' + x.i }))) }] } }] }); }
      const it = JSON.parse(t.split('Dữ liệu cần dịch:\n')[1]); return Response.json({ candidates: [{ content: { parts: [{ text: JSON.stringify(it.map((x: any) => ({ i: x.i, t: 'Nháp ' + x.i }))) }] } }] });
    }) as any; return seen; };
    const run = async (fail: boolean) => { const seen = make(fail), got: string[] = []; const p = translate({ ...req, polish: true, tone: 'fun', accent: 'nam', taste: [['Hi.', 'Ê!']], brief: 'Phim hài.', secs: req.lines.map(() => 2) }, 'k', new AbortController().signal, (at, t) => t.forEach((x, i) => { got[at + i] = x; }), () => {}); const q = p.then((n) => n, (e) => 'LỖI ' + e); await vi.runAllTimersAsync(); return { seen, got, note: await q }; };
    const a = await run(false);
    expect(a.got[0]).toBe('Nháp 0'); expect(a.got[1]).toBe('Hay 1'); expect(a.got).toHaveLength(65);
    for (const k of ['miền Nam', 'Hi. → Ê!', 'Phim hài.', 'hợp phim hài', '"s":2']) expect(a.seen[0]).toContain(k);
    const b = await run(true);
    expect(b.got).toHaveLength(65); expect(b.got[64]).toBe('Nháp 64'); 
  });
  it('AI trả lại tiếng Anh: hỏi lại, không giao câu tiếng Anh; lượt trau chuốt trả tiếng Anh thì giữ bản nháp', async () => {
    const en = 'Because you only want to use it to beat up your friends illustrations and things like that', lines = ['Because you only want to use it to beat up your friends.', 'I never wanted any of this.', 'We should leave before the storm.'];
    let asked = 0;
    globalThis.fetch = (async (_u: any, init: any) => {
      const t = JSON.parse(init.body).contents[0].parts[0].text as string, out = (o: any) => Response.json({ candidates: [{ content: { parts: [{ text: JSON.stringify(o) }] } }] });
      if (t.includes('Bản nháp:\n')) return out([{ i: 0, t: en }, { i: 1, t: 'Có ai muốn thế này đâu.' }]);
      const it = JSON.parse(t.split('Dữ liệu cần dịch:\n')[1]); asked++;
      return out(it.map((x: any) => ({ i: x.i, t: x.i === 2 ? x.goc : asked === 1 && x.i === 0 ? en : ['Tại mày chỉ định lấy nó đi đánh bạn thôi.', 'Tôi đâu có muốn vậy.'][x.i] })));
    }) as any;
    const got: string[] = []; const p = translate({ ...req, lines, polish: true }, 'k', new AbortController().signal, (at, t) => t.forEach((x, i) => { got[at + i] = x; }), () => {}); await vi.runAllTimersAsync(); await p;
    expect(got).toEqual(['Tại mày chỉ định lấy nó đi đánh bạn thôi.', 'Có ai muốn thế này đâu.', '']); expect(asked).toBe(3);
  });
  it('chờ đúng model: không đụng model khác', async () => {
    const t0 = Date.now(), calls = fake(() => (Date.now() - t0 < 400000 ? 503 : 200)), got: string[] = [];
    const p = translate({ ...req, onBusy: 'wait' }, 'k', new AbortController().signal, (at, t) => t.forEach((x, i) => { got[at + i] = x; }), () => {}); await vi.runAllTimersAsync(); await p;
    expect(new Set(calls)).toEqual(new Set(['gemini-3.7-flash'])); expect(got).toHaveLength(65);
  });
  it('hết lượt ngày: bỏ model đó, không thử lại; hết sạch thì báo ngay', async () => {
    const calls: string[] = [], day = (all: boolean) => { globalThis.fetch = (async (u: any, init: any) => {
      const m = /models\/(.+):/.exec(String(u))![1]; calls.push(m);
      if (all || m === 'gemini-3.7-flash') return new Response(JSON.stringify({ error: { message: 'quota', details: [{ violations: [{ quotaId: 'GenerateRequestsPerDayPerProjectPerModel-FreeTier' }] }] } }), { status: 429 });
      const it = JSON.parse(JSON.parse(init.body).contents[0].parts[0].text.split('Dữ liệu cần dịch:\n')[1]); return Response.json({ candidates: [{ content: { parts: [{ text: JSON.stringify(it.map((x: any) => ({ i: x.i, t: 'Dịch ' + x.i }))) }] } }] });
    }) as any; };
    day(false); const a = go(); await vi.runAllTimersAsync(); await a.p; expect(a.got).toHaveLength(65); expect(calls.filter((m) => m === 'gemini-3.7-flash')).toHaveLength(1);
    forgetSpent(); calls.length = 0; day(true); const t0 = Date.now(), b = go(); await vi.runAllTimersAsync(); expect((await b.p).e!.message).toContain('hết lượt'); expect(calls).toHaveLength(4); expect(Date.now() - t0).toBeLessThan(5000);
  });
  it('sai tên model thì báo ngay', async () => {
    fake(() => 404); const r = go(); await vi.runAllTimersAsync();
    expect((await r.p).e!.message).toContain('không có model');
  });
  it('bấm Dừng lúc đang chờ là dừng ngay', async () => {
    fake(() => 503); const a = new AbortController(), r = go(a.signal);
    await vi.advanceTimersByTimeAsync(20000); a.abort(); await vi.advanceTimersByTimeAsync(0);
    expect((await r.p).e!.constructor.name).toBe('Cancelled');
  });
  const lines = (n: number) => Array.from({ length: n }, (_, i) => `Line ${i}.`);
  /** Giả lập máy chủ: answer nhận lời nhắc và các mục, trả về chữ thô */
  const server = (answer: (items: any[], text: string, n: number) => string | number, when = () => 200) => { const seen: { m: string; n: number; polish: boolean; at: number }[] = []; globalThis.fetch = (async (u: any, init: any) => {
    const m = /models\/(.+):/.exec(String(u))![1], t = JSON.parse(init.body).contents[0].parts[0].text as string, polish = t.includes('Bản nháp:\n'), items = JSON.parse(t.split(polish ? 'Bản nháp:\n' : 'Dữ liệu cần dịch:\n')[1]);
    seen.push({ m, n: items.length, polish, at: Date.now() }); void when;
    const a = answer(items, t, seen.length);
    if (a === 429) return Response.json({ error: { message: 'quota', details: [{ violations: [{ quotaId: 'GenerateRequestsPerDayPerProjectPerModel-FreeTier' }] }] } }, { status: 429 });
    if (a === 0) return Response.json({ promptFeedback: { blockReason: 'PROHIBITED_CONTENT' } });
    if (typeof a === 'number') return Response.json({ error: { message: 'bận' } }, { status: a });
    return Response.json({ candidates: [{ content: { parts: [{ text: a }] } }] });
  }) as any; return seen; };
  const all = (it: any[]) => JSON.stringify(it.map((x) => ({ i: x.i, t: (x.nhap ? 'Hay ' : 'Dịch ') + x.i })));

  it('tập 400 câu: 8 lượt khi trau chuốt, 4 lượt khi tiết kiệm (có tự sửa trong lượt)', async () => {
    const seen = server((it) => all(it)), a = go(undefined, { lines: lines(400), polish: true }); await vi.runAllTimersAsync(); await a.p;
    expect(seen).toHaveLength(8); expect(a.got.filter((x) => x.startsWith('Hay'))).toHaveLength(400);
    let self = 0; const s2 = server((it, t) => { if (t.includes('viết "nhap" trước')) self++; return JSON.stringify(it.map((x) => ({ i: x.i, nhap: 'nháp thô', t: 'Dịch ' + x.i }))); });
    const b = go(undefined, { lines: lines(400), polish: false }); await vi.runAllTimersAsync(); await b.p;
    expect(s2).toHaveLength(4); expect(self).toBe(4); expect(b.got).toHaveLength(400); expect(b.got.every((x, i) => x === 'Dịch ' + i)).toBe(true);
  });
  it('sót vài câu: lượt trau chuốt vá luôn, không tốn lượt riêng', async () => {
    const seen = server((it, t) => (t.includes('Bản nháp:\n') ? all(it) : all(it.filter((x) => x.i % 20)))), a = go(undefined, { lines: lines(100), polish: true }); await vi.runAllTimersAsync(); await a.p;
    expect(seen).toHaveLength(2); expect(a.got.every(Boolean)).toBe(true); expect(a.got).toHaveLength(100);
  });
  it('câu trả lời bị cắt ngang: giữ mục đã xong, chỉ hỏi lại phần thiếu', async () => {
    const seen = server((it, _t, n) => { const x = all(it); return n === 1 ? x.slice(0, Math.floor(x.length * 0.8)) : x; }), a = go(undefined, { lines: lines(100) }); await vi.runAllTimersAsync(); await a.p;
    expect(seen).toHaveLength(2); expect(seen[1].n).toBeLessThan(25); expect(a.got.every((x, i) => x === 'Dịch ' + i)).toBe(true);
  });
  it('Gemini từ chối cả nhóm vì một câu: chia nhỏ, chỉ mất nhóm nhỏ chứa câu đó', async () => {
    server((it) => (it.some((x) => x.i === 7) ? 0 : all(it))); const a = go(undefined, { lines: lines(200) }); await vi.runAllTimersAsync(); const x = await a.p;
    expect(x.e).toBeUndefined(); expect(a.got).toHaveLength(200); expect(a.got.filter((t) => !t).length).toBeLessThanOrEqual(40);
    server(() => 0); const b = go(undefined, { lines: lines(30) }); await vi.runAllTimersAsync(); expect((await b.p).e!.message).toContain('PROHIBITED_CONTENT');
  });
  it('ưu tiên model chính: chờ chút rồi mới đổi, xong lại quay về model chính', async () => {
    const t0 = Date.now(), calls = fake((m) => (m === 'gemini-3.7-flash' && Date.now() - t0 < 5000 ? 503 : 200)), a = go(undefined, {}); await vi.runAllTimersAsync(); const x = await a.p;
    expect(new Set(calls)).toEqual(new Set(['gemini-3.7-flash'])); expect(x.note).toBe('');
    const c2 = fake((m, n) => (m === 'gemini-3.7-flash' && n < 4 ? 503 : 200)), b = go(undefined, { lines: lines(300) }); await vi.runAllTimersAsync(); const y = await b.p;
    expect(c2).toEqual(['gemini-3.7-flash', 'gemini-3.7-flash', 'gemini-3.7-flash', 'gemini-3.6-flash', 'gemini-3.7-flash', 'gemini-3.7-flash']); expect(y.note).toContain('gemini-3.6-flash');
  });
  it('ưu tiên model chính: hết lượt ngày thì sang model ngang cỡ, không dùng bản lite', async () => {
    const seen = server((it) => all(it)); const f = globalThis.fetch; globalThis.fetch = (async (u: any, i: any) => (/3\.[67]-flash:/.test(String(u)) ? (seen.push({ m: 'x', n: 0, polish: false, at: 0 }), Response.json({ error: { message: 'q', d: 'PerDay' } }, { status: 429 })) : f(u, i))) as any;
    const a = go(undefined, {}); await vi.runAllTimersAsync(); await a.p; expect(a.got).toHaveLength(65); expect(seen.map((x) => x.m)).toEqual(['x', 'x', 'gemini-3.5-flash']);
  });
  it('hết sạch lượt: chờ tới giờ có lượt mới rồi dịch tiếp, không lặp vô hạn, bấm Dừng được', async () => {
    vi.setSystemTime(new Date('2026-12-31T07:21:00Z')); // 14:21 giờ Việt Nam
    expect(untilReset()).toBe(39 * 60e3); expect(untilReset(+new Date('2026-07-01T06:00:00Z'))).toBe(3600e3); // giờ mùa hè: 14:00
    const open = +new Date('2026-12-31T08:05:00Z'), seen = server((it) => (Date.now() < open ? 429 : all(it))), a = go(undefined, { resume: true, lines: lines(200) }); await vi.runAllTimersAsync(); const x = await a.p;
    expect(x.e).toBeUndefined(); expect(a.got).toHaveLength(200); expect(a.status.some((s) => s.includes('Tự làm tiếp lúc'))).toBe(true);
    expect(seen.length).toBeLessThan(12); expect(Date.now() - open).toBeLessThan(15 * 60e3);
    forgetSpent(); server(() => 429); const c = new AbortController(), b = go(c.signal, { resume: true }); await vi.advanceTimersByTimeAsync(60e3); c.abort(); await vi.advanceTimersByTimeAsync(0); expect((await b.p).e!.constructor.name).toBe('Cancelled');
  });
  it('đang trau chuốt mà lỗi hẳn: vẫn giao bản nháp', async () => {
    server((it, t) => (t.includes('Bản nháp:\n') ? 429 : all(it))); const a = go(undefined, { lines: lines(200), polish: true }); await vi.runAllTimersAsync(); await a.p;
    expect(a.got.slice(0, 100).every(Boolean)).toBe(true);
  });
});
describe('Hiện dần', () => {
  beforeEach(() => forgetSpent());
  /** Giả máy chủ gửi chữ từng mẩu; cut: đứt sau số mẩu này */
  const sse = (text: string, cut = 0) => { const enc = new TextEncoder(), n = Math.ceil(text.length / 6); let k = 0; return new Response(new ReadableStream({ async pull(c) { await new Promise((r) => setTimeout(r, 130)); if (cut && k === cut) return c.error(new Error('đứt')); if (k * n >= text.length) return c.close(); c.enqueue(enc.encode(`data: ${JSON.stringify({ candidates: [{ content: { parts: [{ text: 'đang nghĩ', thought: true }, { text: text.slice(k * n, ++k * n) }] } }] })}\r\n\r\n`)); } }), { headers: { 'content-type': 'text/event-stream' } }); };
  const run = async (cutPolish = 0) => {
    globalThis.fetch = (async (u: any, init: any) => { expect(String(u)).toContain(':streamGenerateContent?alt=sse'); const t = JSON.parse(init.body).contents[0].parts[0].text, p = t.includes('Bản nháp:\n'), it = JSON.parse(t.split(p ? 'Bản nháp:\n' : 'Dữ liệu cần dịch:\n')[1]); return sse(JSON.stringify(it.map((x: any) => ({ i: x.i, t: `${p ? 'Mượt' : 'Nháp'} "${x.i}" đây` }))), p ? cutPolish : 0); }) as any;
    const log: [number, string, boolean][] = [], now: [string, boolean][] = [], c = new AbortController();
    const p = translate({ ...req, polish: true, lines: Array.from({ length: 12 }, (_, i) => `Line ${i}`) }, 'k', c.signal, (at, t, r) => t.forEach((x, k) => { log.push([at + k, x, !!r?.[k]]); now[at + k] = [x, !!r?.[k]]; }), (s) => { if (cutPolish && /thử lại|bận/.test(s)) c.abort(); });
    return { p, log, now };
  };
  it('câu nháp hiện ra trước khi cả nhóm xong, rồi được thay bằng bản trau chuốt', async () => {
    const { p, log, now } = await run(); await p;
    const first = log.findIndex((x) => x[1].startsWith('Mượt')); expect(first).toBe(12); expect(new Set(log.slice(0, 12).map((x) => x[0])).size).toBe(12); expect(log.slice(0, 12).every((x) => x[2])).toBe(true);
    expect(now).toEqual(Array.from({ length: 12 }, (_, i) => [`Mượt "${i}" đây`, false]));
  });
  it('mạng đứt lúc đang trau chuốt: phần đã nhận vẫn giữ, phần còn lại ghi nợ', async () => {
    const { p, now } = await run(5); await expect(p).rejects.toThrow();
    const ok = now.filter((x) => !x[1]).length; expect(ok).toBeGreaterThan(0); expect(ok).toBeLessThan(12); expect(now.every((x) => (x[1] ? x[0].startsWith('Nháp') : x[0].startsWith('Mượt')))).toBe(true);
  });
  it('nhận lại cùng một dòng: thay chứ không cộng thêm', () => {
    const src = [0, 1, 2].map((i) => ({ id: `s${i}`, start: i * 3000, end: i * 3000 + 2000, text: i === 1 ? '- Hi.\n- Bye.' : `Line ${i} here.` })), plan = planTranslation(src, src);
    expect(plan.take(0, ['A', 'B'], [true, true])).toHaveLength(1); expect(plan.take(2, ['C'], [true])[0].text).toBe('B\nC'); expect(plan.take(1, ['B2', 'C2'])[0]).toMatchObject({ text: 'B2\nC2' });
    expect(plan.ready).toHaveLength(2); expect(plan.take(1, ['B2', 'C2'])).toHaveLength(0); plan.take(3, ['']); expect(plan.empty).toBe(1); plan.take(3, ['D']); expect(plan.empty).toBe(0);
  });
});
describe('Trau chuốt bù', () => {
  beforeEach(() => forgetSpent());
  const src = Array.from({ length: 30 }, (_, i) => ({ id: `s${i}`, start: i * 3000, end: i * 3000 + 2000, text: i === 12 ? '- Hi.\n- Bye.' : `Line ${i} is here.` }));
  const dst = src.map((c, i) => ({ id: `d${i}`, start: c.start, end: c.end, text: i === 12 ? '- Chào.\n- Tạm biệt.' : `Nháp ${i}`, srcIds: [c.id], ...(i === 5 || i === 12 || i === 20 ? { rough: true } : {}), ...(i === 20 ? { mine: true } : {}) }));
  it('chỉ gửi câu còn nợ và vài câu quanh nó; câu người dùng tự sửa không tính', () => {
    expect(roughCues(src, dst).map((c) => c.id)).toEqual(['s5', 's12']);
    const { plan, drafts, keep, count } = planPolish(src, dst); expect(count).toBe(2);
    expect(plan.lines).toHaveLength(15); expect(keep.filter((x) => !x)).toHaveLength(3); expect(drafts[plan.lines.indexOf('Line 5 is here.')]).toBe('Nháp 5');
    // Thiếu một dòng của câu hai người nói: giữ cả câu cũ
    plan.take(0, plan.lines.map((l, k) => (keep[k] || l.includes('Bye') ? '' : 'Hay ' + l))); expect(plan.ready.map((d) => d.srcIds[0])).toEqual(['s5']); expect(plan.ready[0].rough).toBeUndefined();
  });
  it('gửi đi: câu đã xong được đánh dấu, chỉ trả về câu cần sửa, một lượt', async () => {
    let n = 0; globalThis.fetch = (async (_u: any, init: any) => { n++; const t = JSON.parse(init.body).contents[0].parts[0].text, it = JSON.parse(t.split('Bản nháp:\n')[1]); expect(it.filter((x: any) => x.xong)).toHaveLength(3); return Response.json({ candidates: [{ content: { parts: [{ text: JSON.stringify(it.map((x: any) => ({ i: x.i, t: 'Hay ' + x.i }))) }] } }] }); }) as any;
    const got: string[] = []; await translate({ ...req, polish: true, lines: ['a b', 'c d', 'e f', 'g h'], drafts: ['A', 'B', 'C', 'D'], keep: [true, false, true, true] }, 'k', new AbortController().signal, (at, t) => t.forEach((x, i) => { got[at + i] = x; }), () => {});
    expect(n).toBe(1); expect(got).toEqual(['', 'Hay 1', '', '']);
  });
  it('AI trả thiếu lúc trau chuốt: đúng câu thiếu bị ghi nợ', async () => {
    globalThis.fetch = (async (_u: any, init: any) => { const t = JSON.parse(init.body).contents[0].parts[0].text, p = t.includes('Bản nháp:\n'), it = JSON.parse(t.split(p ? 'Bản nháp:\n' : 'Dữ liệu cần dịch:\n')[1]); return Response.json({ candidates: [{ content: { parts: [{ text: JSON.stringify(it.filter((x: any) => !p || x.i % 10).map((x: any) => ({ i: x.i, t: 'Dịch ' + x.i }))) }] } }] }); }) as any;
    const r: boolean[] = []; await translate({ ...req, polish: true }, 'k', new AbortController().signal, (at, t, x) => t.forEach((_, i) => { r[at + i] = !!x?.[i]; }), () => {});
    expect(r.flatMap((x, i) => (x ? [i] : []))).toEqual([0, 10, 20, 30, 40, 50, 60]);
  });
});
describe('Chia nhóm câu', () => {
  it('ít nhóm nhất, cắt ở chỗ lặng dài, không nhóm nào quá lớn', () => {
    expect(chunkEnds(0)).toEqual([]); expect(chunkEnds(120)).toEqual([120]); expect(chunkEnds(121)).toEqual([61, 121]); expect(chunkEnds(400)).toEqual([100, 200, 300, 400]);
    const g = Array(400).fill(0.5); g[88] = 9; g[190] = 12; g[305] = 7; expect(chunkEnds(400, g)).toEqual([88, 190, 305, 400]);
    for (let n = 1; n < 900; n += 7) for (const s of [1, 2, 3]) { const gaps = Array.from({ length: n }, (_, i) => ((i * 7919 * s) % 97) / 10), e = chunkEnds(n, gaps); expect(e[e.length - 1]).toBe(n); expect(e).toHaveLength(Math.ceil(n / 120)); e.forEach((x, k) => { const c = x - (k ? e[k - 1] : 0); expect(c).toBeGreaterThan(0); expect(c).toBeLessThanOrEqual(120); }); }
  });
});
