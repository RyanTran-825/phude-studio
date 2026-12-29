import { Cancelled } from './ff';

export interface TranslateReq {
  engine: 'google' | 'gemini';
  from: string; to: string; toName: string;
  lines: string[];
  model?: string; note?: string;
}

/** Chờ, nhưng bấm Dừng là thôi ngay. */
const sleep = (ms: number, signal: AbortSignal) => new Promise<void>((ok, no) => {
  if (signal.aborted) return no(new Cancelled());
  const stop = () => { clearTimeout(t); no(new Cancelled()); };
  const t = setTimeout(() => { signal.removeEventListener('abort', stop); ok(); }, ms);
  signal.addEventListener('abort', stop, { once: true });
});
class HttpError extends Error { constructor(public status: number, msg: string) { super(msg); } }

async function get(url: string, init: RequestInit, signal: AbortSignal, tries = 4): Promise<any> {
  for (let i = 0; ; i++) {
    if (signal.aborted) throw new Cancelled();
    let res: Response;
    try {
      res = await fetch(url, { ...init, signal: AbortSignal.any([signal, AbortSignal.timeout(90000)]) });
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

const clean = (s: string) => s.replace(/\s*\n\s*/g, ' ').trim();

async function google(req: TranslateReq, signal: AbortSignal, onPart: (at: number, t: string[]) => void) {
  const call = async (text: string) => {
    const q = new URLSearchParams({ client: 'gtx', sl: req.from, tl: req.to, dt: 't' });
    const j = await get(`https://translate.googleapis.com/translate_a/single?${q}`, {
      method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ q: text }),
    }, signal);
    return ((j?.[0] ?? []) as any[]).map((x) => x?.[0] ?? '').join('');
  };
  for (let i = 0; i < req.lines.length;) {
    const batch: string[] = [];
    let len = 0;
    while (i + batch.length < req.lines.length && batch.length < 15 && (len += req.lines[i + batch.length].length) < 3500)
      batch.push(clean(req.lines[i + batch.length]) || '-');
    if (!batch.length) batch.push(clean(req.lines[i]).slice(0, 4500));
    let out = (await call(batch.join('\n'))).split('\n').map((s) => s.trim());
    if (out.length !== batch.length) {
      // Dòng bị gộp hoặc tách: dịch lại từng câu để không lệch câu nào
      out = [];
      for (const l of batch) out.push(clean(await call(l)));
    }
    onPart(i, out);
    i += batch.length;
    await sleep(150, signal);
  }
}

/** Model dự phòng khi model đã chọn quá tải hoặc hết lượt. Chỉ gồm model cùng cỡ hoặc nhẹ hơn. */
const SPARE = ['gemini-3.6-flash', 'gemini-3.5-flash', 'gemini-3.5-flash-lite'];
const WAITS = [15, 30, 60, 60, 120];

async function gemini(req: TranslateReq, key: string, signal: AbortSignal, onPart: (at: number, t: string[]) => void, onStatus: (text: string, p: number) => void): Promise<string> {
  const SIZE = 30, first = req.model || 'gemini-3.7-flash';
  let models = [...new Set([first, ...SPARE])], at = 0;
  const used = new Set<string>();
  /** Gọi model đang chạy được; bận thì sang model kế, tất cả đều bận thì chờ rồi thử lại từ model đã chọn. */
  const send = async (init: RequestInit) => {
    for (let round = 0; ; round++) {
      let last: HttpError | undefined;
      for (const m of [...models]) {
        try {
          const j = await get(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(m)}:generateContent`, init, signal, 1);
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
          onStatus(`Gemini đang bận, thử model khác`, at / req.lines.length);
        }
      }
      if (round >= WAITS.length) throw new Error(last?.status === 429
        ? `Key Gemini đã hết lượt dùng. Chờ hạn mức làm mới, hoặc chuyển sang Google Dịch. ${last.message}`
        : 'Mọi model Gemini đều quá tải, đã thử lại nhiều lần trong khoảng 5 phút. Phần đã dịch vẫn được giữ: lát nữa bấm dịch tiếp, hoặc chuyển sang Google Dịch.');
      models = [first, ...models.filter((x) => x !== first)];
      for (let s = WAITS[round]; s > 0; s -= 1) { onStatus(`Gemini quá tải, tự thử lại sau ${s} giây`, at / req.lines.length); await sleep(1000, signal); }
    }
  };
  let tail: string[] = [];
  const ask = async (items: { i: number; t: string }[], ctx: string[]) => {
    const prompt = [
      `Bạn là người dịch phụ đề phim. Dịch từng câu sang ${req.toName}.`,
      'Các câu nối tiếp nhau trong cùng một cảnh, nên hãy dịch theo ngữ cảnh: xưng hô nhất quán, lời thoại tự nhiên, ngắn gọn để kịp đọc.',
      'Mỗi mục vào phải có đúng một mục ra cùng số i. Không gộp, không tách, không thêm ghi chú. Đặt dấu câu đầy đủ, đúng chỗ ngắt nghỉ tự nhiên khi nói.',
      req.note ? `Yêu cầu riêng của người dùng: ${req.note}` : '',
      ctx.length ? `Các câu ngay trước đó (chỉ để hiểu ngữ cảnh, không dịch lại):\n${ctx.join('\n')}` : '',
      `Dữ liệu cần dịch:\n${JSON.stringify(items)}`,
    ].filter(Boolean).join('\n\n');
    const j = await send({
      method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
      body: JSON.stringify({
        contents: [{ role: 'user', parts: [{ text: prompt }] }],
        generationConfig: {
          responseMimeType: 'application/json',
          responseSchema: { type: 'ARRAY', items: { type: 'OBJECT', properties: { i: { type: 'INTEGER' }, t: { type: 'STRING' } }, required: ['i', 't'] } },
        },
      }),
    });
    const cand = j?.candidates?.[0];
    const text = (cand?.content?.parts ?? []).filter((p: any) => !p.thought).map((p: any) => p.text ?? '').join('');
    if (!text) throw new Error(`Gemini không trả kết quả (${cand?.finishReason ?? j?.promptFeedback?.blockReason ?? 'không rõ lý do'}).`);
    try {
      return new Map<number, string>((JSON.parse(text) as any[]).map((x) => [Number(x.i), clean(String(x.t ?? ''))]));
    } catch { return new Map<number, string>(); }
  };
  for (let i = 0; i < req.lines.length; i += SIZE) {
    at = i;
    const items = req.lines.slice(i, i + SIZE).map((t, k) => ({ i: i + k, t: clean(t) }));
    const got = await ask(items, tail);
    for (let r = 0; r < 2; r++) {
      const missing = items.filter((x) => !got.get(x.i));
      if (!missing.length) break;
      (await ask(missing, tail)).forEach((v, k) => got.set(k, v));
    }
    const out = items.map((x) => got.get(x.i) ?? '');
    onPart(i, out);
    tail = items.slice(-6).map((x, k) => `${x.t} => ${out[out.length - Math.min(6, items.length) + k]}`);
  }
  used.delete(first);
  return used.size ? `Có lúc ${first} quá tải nên một phần do ${[...used].join(', ')} dịch.` : '';
}

export const translate = async (req: TranslateReq, key: string, signal: AbortSignal, onPart: (at: number, t: string[]) => void, onStatus: (text: string, p: number) => void): Promise<string> => {
  if (req.engine === 'google') { await google(req, signal, onPart); return ''; }
  if (!key) throw new Error('Chưa có API key Gemini. Nhập key trong thẻ Dịch.');
  return gemini(req, key, signal, onPart, onStatus);
};
