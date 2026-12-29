import { Cancelled } from './ff';

export interface TranslateReq {
  engine: 'google' | 'gemini';
  from: string; to: string; toName: string;
  lines: string[];
  model?: string; note?: string;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function get(url: string, init: RequestInit, signal: AbortSignal): Promise<any> {
  for (let i = 0; ; i++) {
    if (signal.aborted) throw new Cancelled();
    let res: Response;
    try {
      res = await fetch(url, { ...init, signal: AbortSignal.any([signal, AbortSignal.timeout(90000)]) });
    } catch (e: any) {
      if (signal.aborted) throw new Cancelled();
      if (i < 2) { await sleep(1200 * (i + 1)); continue; }
      throw new Error('Không kết nối được máy chủ dịch. Kiểm tra mạng rồi thử lại.');
    }
    if (res.ok) return res.json();
    if ((res.status === 429 || res.status >= 500) && i < 4) { await sleep(2500 * 2 ** i); continue; }
    const body = await res.text().catch(() => '');
    let msg = '';
    try { msg = JSON.parse(body).error?.message ?? ''; } catch { /* không phải JSON */ }
    if (res.status === 429) throw new Error('Dịch vụ báo quá nhiều yêu cầu. Chờ vài phút rồi bấm dịch lại. ' + msg);
    if (res.status === 400 && /API key/i.test(msg)) throw new Error('API key Gemini không đúng.');
    throw new Error(`Dịch vụ trả lỗi ${res.status}. ${msg}`);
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
    while (i + batch.length < req.lines.length && batch.length < 40 && (len += req.lines[i + batch.length].length) < 3500)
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
    await sleep(150);
  }
}

async function gemini(req: TranslateReq, key: string, signal: AbortSignal, onPart: (at: number, t: string[]) => void) {
  const SIZE = 50;
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(req.model || 'gemini-3.7-flash')}:generateContent`;
  let tail: string[] = [];
  const ask = async (items: { i: number; t: string }[], ctx: string[]) => {
    const prompt = [
      `Bạn là người dịch phụ đề phim. Dịch từng câu sang ${req.toName}.`,
      'Các câu nối tiếp nhau trong cùng một cảnh, nên hãy dịch theo ngữ cảnh: xưng hô nhất quán, lời thoại tự nhiên, ngắn gọn để kịp đọc.',
      'Mỗi mục vào phải có đúng một mục ra cùng số i. Không gộp, không tách, không thêm ghi chú. Nếu một câu bị cắt qua nhiều mục thì bản dịch cũng chia tương ứng.',
      req.note ? `Yêu cầu riêng của người dùng: ${req.note}` : '',
      ctx.length ? `Các câu ngay trước đó (chỉ để hiểu ngữ cảnh, không dịch lại):\n${ctx.join('\n')}` : '',
      `Dữ liệu cần dịch:\n${JSON.stringify(items)}`,
    ].filter(Boolean).join('\n\n');
    const j = await get(url, {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
      body: JSON.stringify({
        contents: [{ role: 'user', parts: [{ text: prompt }] }],
        generationConfig: {
          responseMimeType: 'application/json',
          responseSchema: { type: 'ARRAY', items: { type: 'OBJECT', properties: { i: { type: 'INTEGER' }, t: { type: 'STRING' } }, required: ['i', 't'] } },
        },
      }),
    }, signal);
    const cand = j?.candidates?.[0];
    const text = (cand?.content?.parts ?? []).filter((p: any) => !p.thought).map((p: any) => p.text ?? '').join('');
    if (!text) throw new Error(`Gemini không trả kết quả (${cand?.finishReason ?? j?.promptFeedback?.blockReason ?? 'không rõ lý do'}).`);
    try {
      return new Map<number, string>((JSON.parse(text) as any[]).map((x) => [Number(x.i), clean(String(x.t ?? ''))]));
    } catch { return new Map<number, string>(); }
  };
  for (let i = 0; i < req.lines.length; i += SIZE) {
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
}

export const translate = (req: TranslateReq, key: string, signal: AbortSignal, onPart: (at: number, t: string[]) => void) => {
  if (req.engine === 'google') return google(req, signal, onPart);
  if (!key) throw new Error('Chưa có API key Gemini. Nhập key trong thẻ Dịch.');
  return gemini(req, key, signal, onPart);
};
