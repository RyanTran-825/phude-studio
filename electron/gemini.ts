import { Cancelled } from './ff';

/** Chờ, nhưng bấm Dừng là thôi ngay. */
export const sleep = (ms: number, signal: AbortSignal) => new Promise<void>((ok, no) => {
  if (signal.aborted) return no(new Cancelled());
  const stop = () => { clearTimeout(t); no(new Cancelled()); };
  const t = setTimeout(() => { signal.removeEventListener('abort', stop); ok(); }, ms);
  signal.addEventListener('abort', stop, { once: true });
});
export class HttpError extends Error { constructor(public status: number, msg: string) { super(msg); } }

export async function get(url: string, init: RequestInit, signal: AbortSignal, tries = 4, timeout = 90000): Promise<any> {
  for (let i = 0; ; i++) {
    if (signal.aborted) throw new Cancelled();
    let res: Response;
    try {
      res = await fetch(url, { ...init, signal: AbortSignal.any([signal, AbortSignal.timeout(timeout)]) });
    } catch (e: any) {
      if (signal.aborted) throw new Cancelled();
      if (i < 2) { await sleep(1200 * (i + 1), signal); continue; }
      throw new Error('Không kết nối được máy chủ dịch. Kiểm tra mạng rồi thử lại.');
    }
    if (res.ok) return res.json();
    if ((res.status === 429 || res.status >= 500) && i < tries) { await sleep(2500 * 2 ** i, signal); continue; }
    const body = await res.text().catch(() => '');
    let msg = '';
    try { msg = JSON.parse(body).error?.message ?? ''; } catch { /* không phải JSON */ }
    if (res.status === 429) throw new HttpError(429, 'Dịch vụ báo quá nhiều yêu cầu. Chờ vài phút rồi bấm dịch lại. ' + msg);
    if (res.status === 400 && /API key/i.test(msg)) throw new Error('API key Gemini không đúng.');
    throw new HttpError(res.status, `Dịch vụ trả lỗi ${res.status}. ${msg}`);
  }
}

/** Model dự phòng khi model đã chọn quá tải hoặc hết lượt. Chỉ gồm model cùng cỡ hoặc nhẹ hơn. */
const SPARE = ['gemini-3.6-flash', 'gemini-3.5-flash', 'gemini-3.5-flash-lite'];
const WAITS = [15, 30, 60, 60, 120];
export const DEFAULT_MODEL = 'gemini-3.7-flash';

/** Gọi model đang chạy được; bận thì sang model kế, tất cả đều bận thì chờ rồi thử lại từ model đã chọn. */
export function geminiGate(key: string, model: string | undefined, signal: AbortSignal, onStatus: (text: string) => void) {
  const first = model || DEFAULT_MODEL, used = new Set<string>();
  let models = [...new Set([first, ...SPARE])];
  const send = async (body: unknown, timeout?: number, rounds = WAITS.length): Promise<any> => {
    const init = { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key }, body: JSON.stringify(body) };
    for (let round = 0; ; round++) {
      let last: HttpError | undefined;
      for (const m of [...models]) {
        try {
          const j = await get(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(m)}:generateContent`, init, signal, 1, timeout);
          used.add(m);
          // Lần sau hỏi thẳng model vừa chạy được, đỡ chờ model đang bận
          models = [m, ...models.filter((x) => x !== m)];
          return j;
        } catch (e: any) {
          if (!(e instanceof HttpError)) throw e;
          if (e.status === 404) {
            if (m === first) throw new Error(`Gemini không có model tên "${m}". Sửa lại ô Model.`);
            models = models.filter((x) => x !== m); continue;
          }
          if (e.status !== 429 && e.status < 500) throw e;
          last = e;
          onStatus('Gemini đang bận, thử model khác');
        }
      }
      if (round >= rounds) throw new Error(last?.status === 429
        ? `Key Gemini đã hết lượt dùng. Chờ hạn mức làm mới, hoặc chuyển sang Google Dịch. ${last.message}`
        : 'Mọi model Gemini đều quá tải, đã thử lại nhiều lần trong khoảng 5 phút. Phần đã dịch vẫn được giữ: lát nữa bấm dịch tiếp, hoặc chuyển sang Google Dịch.');
      models = [first, ...models.filter((x) => x !== first)];
      for (let s = WAITS[round]; s > 0; s -= 1) { onStatus(`Gemini quá tải, tự thử lại sau ${s} giây`); await sleep(1000, signal); }
    }
  };
  return { send, others: () => [...used].filter((m) => m !== first), first };
}
export function textOf(j: any): string {
  const cand = j?.candidates?.[0];
  const text = (cand?.content?.parts ?? []).filter((p: any) => !p.thought).map((p: any) => p.text ?? '').join('');
  if (!text) throw new Error(`Gemini không trả kết quả (${cand?.finishReason ?? j?.promptFeedback?.blockReason ?? 'không rõ lý do'}).`);
  return text;
}
