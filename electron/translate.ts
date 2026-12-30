import { geminiGate, get, sleep, textOf } from './gemini';

export interface TranslateReq {
  engine: 'google' | 'gemini';
  from: string; to: string; toName: string;
  lines: string[];
  model?: string; note?: string;
  /** Bảng nhân vật, và người nói cùng cách xưng hô của từng dòng */
  cast?: string; say?: ({ who: string; say?: string } | null)[];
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

async function gemini(req: TranslateReq, key: string, signal: AbortSignal, onPart: (at: number, t: string[]) => void, onStatus: (text: string, p: number) => void): Promise<string> {
  const SIZE = 30;
  let at = 0;
  const gate = geminiGate(key, req.model, signal, (t) => onStatus(t, at / req.lines.length));
  let tail: string[] = [];
  const ask = async (items: { i: number; t: string; who?: string; say?: string }[], ctx: string[]) => {
    const prompt = [
      `Bạn là người dịch phụ đề phim. Dịch từng câu sang ${req.toName}.`,
      'Các câu nối tiếp nhau trong cùng một cảnh, nên hãy dịch theo ngữ cảnh: xưng hô nhất quán, lời thoại tự nhiên, ngắn gọn để kịp đọc.',
      'Mỗi mục vào phải có đúng một mục ra cùng số i. Không gộp, không tách, không thêm ghi chú. Đặt dấu câu đầy đủ, đúng chỗ ngắt nghỉ tự nhiên khi nói.',
      req.cast ? `${req.cast}\n\nMục nào có "say" thì người nói PHẢI tự xưng và gọi người nghe đúng như vậy khi câu cần đại từ; không đổi giữa chừng, không chêm đại từ khi câu nói tự nhiên không cần. "who" cho biết ai nói với ai, đừng đưa vào bản dịch. Khi nhắc tới người vắng mặt, gọi họ theo vai vế trong bảng. Mục không có "who" thì tự suy ra từ ngữ cảnh và bảng trên.` : '',
      req.note ? `Yêu cầu riêng của người dùng: ${req.note}` : '',
      ctx.length ? `Các câu ngay trước đó (chỉ để hiểu ngữ cảnh, không dịch lại):\n${ctx.join('\n')}` : '',
      `Dữ liệu cần dịch:\n${JSON.stringify(items)}`,
    ].filter(Boolean).join('\n\n');
    const text = textOf(await gate.send({
      contents: [{ role: 'user', parts: [{ text: prompt }] }],
      generationConfig: {
        responseMimeType: 'application/json',
        responseSchema: { type: 'ARRAY', items: { type: 'OBJECT', properties: { i: { type: 'INTEGER' }, t: { type: 'STRING' } }, required: ['i', 't'] } },
      },
    }));
    try {
      return new Map<number, string>((JSON.parse(text) as any[]).map((x) => [Number(x.i), clean(String(x.t ?? ''))]));
    } catch { return new Map<number, string>(); }
  };
  for (let i = 0; i < req.lines.length; i += SIZE) {
    at = i;
    const items = req.lines.slice(i, i + SIZE).map((t, k) => ({ i: i + k, t: clean(t), ...(req.say?.[i + k] ?? {}) }));
    const got = await ask(items, tail);
    for (let r = 0; r < 2; r++) {
      const missing = items.filter((x) => !got.get(x.i));
      if (!missing.length) break;
      (await ask(missing, tail)).forEach((v, k) => got.set(k, v));
    }
    const out = items.map((x) => got.get(x.i) ?? '');
    onPart(i, out);
    tail = items.slice(-6).map((x, k) => `${x.who ? `[${x.who}] ` : ''}${x.t} => ${out[out.length - Math.min(6, items.length) + k]}`);
  }
  const others = gate.others();
  return others.length ? `Có lúc ${gate.first} quá tải nên một phần do ${others.join(', ')} dịch.` : '';
}

export const translate = async (req: TranslateReq, key: string, signal: AbortSignal, onPart: (at: number, t: string[]) => void, onStatus: (text: string, p: number) => void): Promise<string> => {
  if (req.engine === 'google') { await google(req, signal, onPart); return ''; }
  if (!key) throw new Error('Chưa có API key Gemini. Nhập key trong thẻ Dịch.');
  return gemini(req, key, signal, onPart, onStatus);
};
