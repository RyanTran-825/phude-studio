import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
vi.mock('../electron/ff', () => ({ Cancelled: class Cancelled extends Error {} }));
import { translate } from '../electron/translate';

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
  beforeEach(() => { vi.useFakeTimers(); }); afterEach(() => { vi.useRealTimers(); globalThis.fetch = real; });
  it('model bận thì chuyển model khác, đủ câu, có báo', async () => {
    const calls = fake((m) => (m === 'gemini-3.7-flash' ? 503 : 200)), r = go();
    await vi.runAllTimersAsync(); const x = await r.p;
    expect(r.got).toHaveLength(65); expect(r.got[64]).toBe('Dịch 64');
    expect(x.note).toContain('gemini-3.6-flash');
    expect(calls.filter((m) => m === 'gemini-3.7-flash')).toHaveLength(2);
  });
  it('tất cả bận một lúc rồi hết: tự chờ và dịch tiếp', async () => {
    const t0 = Date.now(); fake(() => (Date.now() - t0 < 60000 ? 503 : 200)); const r = go();
    await vi.runAllTimersAsync(); await r.p;
    expect(r.got).toHaveLength(65); expect(r.status.some((s) => s.includes('tự thử lại sau'))).toBe(true);
  });
  it('bận mãi: báo rõ, giữ phần đã dịch', async () => {
    fake((_, n) => (n === 1 ? 200 : 503)); const r = go();
    await vi.runAllTimersAsync(); const x = await r.p;
    expect(r.got).toHaveLength(30); expect(x.e!.message).toContain('quá tải');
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
