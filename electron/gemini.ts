import { Cancelled } from './ff';

/** Chờ, nhưng bấm Dừng là thôi ngay. */
export const sleep = (ms: number, signal: AbortSignal) => new Promise<void>((ok, no) => {
  if (signal.aborted) return no(new Cancelled());
  const stop = () => { clearTimeout(t); no(new Cancelled()); };
  const t = setTimeout(() => { signal.removeEventListener('abort', stop); ok(); }, ms);
  signal.addEventListener('abort', stop, { once: true });
});
export class HttpError extends Error {
  /** daily: hết lượt của cả ngày. wait: số giây máy chủ bảo chờ. */
  constructor(public status: number, msg: string, public daily = false, public wait = 0) { super(msg); }
}

/** Đọc kết quả theo dòng chảy (SSE), báo phần chữ đã có sau mỗi mẩu. Trả về đúng dạng của lần gọi thường. */
async function readStream(res: Response, onText: (text: string) => void): Promise<any> {
  const dec = new TextDecoder(), rd = res.body!.getReader();
  let buf = '', text = '', last: any = null;
  const eat = (line: string) => {
    if (!line.startsWith('data:')) return;
    let j: any;
    try { j = JSON.parse(line.slice(5)); } catch { return; }
    if (j.error) throw new HttpError(j.error.code ?? 500, `Dịch vụ trả lỗi ${j.error.code ?? 500}. ${j.error.message ?? ''}`);
    last = j;
    const add = (j.candidates?.[0]?.content?.parts ?? []).filter((p: any) => !p.thought).map((p: any) => p.text ?? '').join('');
    if (add) onText(text += add);
  };
  for (;;) {
    const { done, value } = await rd.read();
    buf += done ? dec.decode() + '\n' : dec.decode(value, { stream: true });
    const lines = buf.split(/\r?\n/); buf = lines.pop()!;
    lines.forEach(eat);
    if (done) break;
  }
  const c = last?.candidates?.[0];
  return { ...last, candidates: [{ ...c, content: { parts: text ? [{ text }] : [] } }] };
}

export async function get(url: string, init: RequestInit, signal: AbortSignal, tries = 4, timeout = 90000, onText?: (text: string) => void): Promise<any> {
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
    if (res.ok) {
      // Mạng đứt giữa chừng: coi như máy chủ bận để được thử lại, chứ không bỏ cả lượt dịch
      try { return onText && res.body && /event-stream/.test(res.headers.get('content-type') ?? '') ? await readStream(res, onText) : await res.json(); } catch (e: any) {
        if (signal.aborted) throw new Cancelled();
        if (e instanceof HttpError) throw e;
        throw new HttpError(503, 'Mất kết nối giữa chừng.');
      }
    }
    if ((res.status === 429 || res.status >= 500) && i < tries) { await sleep(2500 * 2 ** i, signal); continue; }
    const body = await res.text().catch(() => '');
    let msg = '';
    try { msg = JSON.parse(body).error?.message ?? ''; } catch { /* không phải JSON */ }
    if (res.status === 429) throw new HttpError(429, 'Dịch vụ báo quá nhiều yêu cầu. Chờ vài phút rồi bấm dịch lại. ' + msg, /PerDay/i.test(body), Math.min(120, Math.ceil(+(/"retryDelay":\s*"([\d.]+)s"/.exec(body)?.[1] ?? 0))));
    if (res.status === 400 && /API key/i.test(msg)) throw new Error('API key Gemini không đúng.');
    throw new HttpError(res.status, `Dịch vụ trả lỗi ${res.status}. ${msg}`);
  }
}

/** Model dự phòng khi model đã chọn quá tải hoặc hết lượt. Chỉ gồm model cùng cỡ hoặc nhẹ hơn. */
const SPARE = ['gemini-3.6-flash', 'gemini-3.5-flash', 'gemini-3.5-flash-lite'];
/** Các quãng chờ (giây) khi mọi model đang được phép thử đều bận. */
const WAITS = { smart: [10, 25, 30, 60, 60, 120], switch: [15, 30, 60, 60, 120], wait: [10, 20, 40, 60, 120, 120, 300, 300, 300, 300, 300] };
export type OnBusy = keyof typeof WAITS;
export const DEFAULT_MODEL = 'gemini-3.7-flash';
/** Model đã hết lượt trong ngày, nhớ tới lúc có lượt mới (tối đa một tiếng) để khỏi gọi thử vô ích. */
const spent = new Map<string, number>();
export const forgetSpent = () => spent.clear();

/** Google cấp lượt mới lúc nửa đêm giờ Thái Bình Dương. Trả về số ms còn lại tính từ now. */
export function untilReset(now = Date.now()): number {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: 'America/Los_Angeles', hourCycle: 'h23', hour: '2-digit', minute: '2-digit', second: '2-digit' }).formatToParts(now).map((x) => [x.type, +x.value]));
  return 864e5 - ((p.hour * 60 + p.minute) * 60 + p.second) * 1000;
}
const hm = (t: number) => new Date(t).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' });
const span = (ms: number) => { const m = Math.max(1, Math.round(ms / 60e3)); return m < 60 ? `${m} phút` : `${Math.floor(m / 60)} giờ ${m % 60} phút`; };

/**
 * Gọi model đang chạy được.
 * 'smart': ưu tiên model đã chọn, bận thì chờ một chút; vẫn bận hoặc hết lượt ngày mới sang model ngang cỡ, và lượt sau lại thử model chính trước.
 * 'switch': model bận thì sang model kế ngay. 'wait': chỉ dùng model đã chọn, bận thì chờ.
 * resume: mọi model đều hết lượt ngày thì chờ tới lúc có lượt mới rồi làm tiếp, thay vì báo lỗi.
 */
export function geminiGate(key: string, model: string | undefined, signal: AbortSignal, onStatus: (text: string) => void, mode: OnBusy = 'smart', resume = false) {
  const first = model || DEFAULT_MODEL, used = new Set<string>(), waits = WAITS[mode] ?? WAITS.smart, id = (m: string) => `${key}|${m}`, PATIENCE = 2;
  let models = mode === 'wait' ? [first] : [...new Set([first, ...SPARE.filter((m) => mode === 'switch' || !m.endsWith('-lite'))])], patience = PATIENCE;
  const send = async (body: unknown, timeout?: number, rounds = waits.length, onText?: (text: string) => void): Promise<any> => {
    const init = { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key }, body: JSON.stringify(body) };
    for (let round = 0; ; round++) {
      let last: HttpError | undefined;
      const live = models.filter((m) => (spent.get(id(m)) ?? 0) <= Date.now());
      if (!live.length) {
        const wait = untilReset();
        if (!resume) throw new Error(`Key Gemini đã hết lượt miễn phí của hôm nay${mode === 'wait' ? ` cho ${first}` : ''}. Phần đã dịch vẫn được giữ. Có lượt mới sau ${span(wait)} nữa (khoảng ${hm(Date.now() + wait)}); ${mode === 'wait' ? 'hoặc cho phép đổi model, ' : ''}hoặc bật thanh toán cho key, hoặc chuyển sang Google Dịch.`);
        // Vừa qua giờ cấp lượt mà vẫn báo hết: Google cập nhật chậm, lát nữa thử lại chứ không đợi sang hôm sau
        const till = Date.now() + (wait > 23 * 3600e3 ? 600e3 : wait + 180e3);
        // Xem giờ thật từng nhịp ngắn, để máy ngủ dậy là làm tiếp ngay
        while (Date.now() < till) { onStatus(`Hết lượt miễn phí hôm nay. Tự làm tiếp lúc ${hm(till)}, còn ${span(till - Date.now())}. Cứ để app mở`); await sleep(Math.min(20e3, Math.max(1, till - Date.now())), signal); }
        for (const m of models) spent.delete(id(m));
        patience = PATIENCE; round = -1; continue;
      }
      const tries = mode === 'smart' && patience > 0 && live.includes(first) ? [first] : live;
      for (const m of tries) {
        try {
          const j = await get(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(m)}:${onText ? 'streamGenerateContent?alt=sse' : 'generateContent'}`, init, signal, 0, timeout, onText);
          used.add(m);
          if (m === first) patience = PATIENCE;
          // Lần sau hỏi thẳng model vừa chạy được, đỡ chờ model đang bận
          if (mode === 'switch') models = [m, ...models.filter((x) => x !== m)];
          return j;
        } catch (e: any) {
          if (!(e instanceof HttpError)) throw e;
          if (e.status === 404) {
            if (m === first) throw new Error(`Gemini không có model tên "${m}". Sửa lại ô Model.`);
            models = models.filter((x) => x !== m); continue;
          }
          if (e.status !== 429 && e.status < 500) throw e;
          if (e.daily) { spent.set(id(m), Date.now() + Math.min(3600e3, untilReset())); if (mode !== 'wait') onStatus(`${m} hết lượt hôm nay, dùng model khác`); continue; }
          last = e;
          if (mode === 'switch') onStatus(`${m} đang ${e.status === 429 ? 'chạm giới hạn mỗi phút' : 'quá tải'}, thử model khác`);
        }
      }
      if (!last) { round--; continue; } // các model vừa thử đều hết lượt ngày hoặc không tồn tại: xét lại danh sách
      if (mode === 'smart' && tries.length === 1 && tries[0] === first && live.length > 1 && --patience <= 0) { onStatus(`${first} vẫn bận, thử model khác`); round--; continue; }
      if (round >= rounds) throw new Error(last.status === 429
        ? `Key Gemini đang chạm giới hạn mỗi phút. Phần đã dịch vẫn được giữ, chờ vài phút rồi bấm dịch tiếp. ${last.message}`
        : `${mode === 'wait' ? first : 'Mọi model Gemini'} vẫn quá tải sau nhiều lần thử. Phần đã dịch vẫn được giữ: lát nữa bấm dịch tiếp${mode === 'wait' ? ', hoặc cho phép đổi model' : ', hoặc chuyển sang Google Dịch'}.`);
      if (mode === 'switch') models = [first, ...models.filter((x) => x !== first)];
      for (let s = Math.max(waits[Math.min(round, waits.length - 1)], last.wait); s > 0; s -= 1) { onStatus(`${last.status === 429 ? 'Chạm giới hạn mỗi phút' : 'Gemini quá tải'}, tự thử lại sau ${s} giây`); await sleep(1000, signal); }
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
