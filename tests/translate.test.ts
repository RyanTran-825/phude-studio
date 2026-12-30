import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
vi.mock('../electron/ff', () => ({ Cancelled: class Cancelled extends Error {} }));
import { translate } from '../electron/translate';
import { forgetSpent } from '../electron/gemini';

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
const go = (signal = new AbortController().signal) => {
  const got: string[] = [], status: string[] = [];
  const p = translate(req, 'k', signal, (at, t) => t.forEach((x, i) => { got[at + i] = x; }), (s) => status.push(s)).then((note) => ({ note }), (e) => ({ e }));
  return { got, status, p: p as Promise<{ note?: string; e?: Error }> };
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
    fake((_, n) => (n === 1 ? 200 : 503)); const r = go();
    await vi.runAllTimersAsync(); const x = await r.p;
    expect(r.got).toHaveLength(45); expect(x.e!.message).toContain('quá tải');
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
    expect(b.got).toHaveLength(65); expect(b.got[64]).toBe('Nháp 64'); expect(b.note).toContain('chưa được trau chuốt');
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
});
