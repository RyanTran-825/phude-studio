import { Cancelled } from './ff';
import { geminiGate, get, sleep, textOf } from './gemini';
import { Accent, styleGuide, Tone } from './style';

export interface TranslateReq {
  engine: 'google' | 'gemini';
  from: string; to: string; toName: string;
  lines: string[];
  model?: string; note?: string;
  /** Bảng nhân vật, và người nói cùng cách xưng hô của từng dòng */
  cast?: string; say?: ({ who: string; say?: string; joke?: string } | null)[];
  tone?: Tone; accent?: Accent;
  /** Đọc lại bản nháp một lượt và viết lại câu còn mùi dịch */
  polish?: boolean;
  /** Số giây mỗi dòng hiện trên màn hình */
  secs?: number[];
  /** Tóm tắt tập phim và không khí, từ lần nhận diện */
  brief?: string;
  /** Những câu người dùng đã tự sửa: mẫu văn phong đáng tin nhất */
  taste?: [string, string][];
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

interface Item { i: number; t: string; s?: number; who?: string; say?: string; joke?: string }
const LIST = { type: 'ARRAY', items: { type: 'OBJECT', properties: { i: { type: 'INTEGER' }, t: { type: 'STRING' } }, required: ['i', 't'] } };

/** Phần chung cho cả dịch, trau chuốt và gợi ý câu khác. */
const setting = (req: TranslateReq) => [
  styleGuide(req.to === 'vi', req.toName, req.tone, req.accent),
  req.brief ? `Về tập phim này: ${req.brief}` : '',
  req.cast ? `${req.cast}\n\nMục nào có "say" thì người nói PHẢI tự xưng và gọi người nghe đúng như vậy khi câu cần đại từ; không đổi giữa chừng, không chêm đại từ khi câu nói tự nhiên không cần. "who" cho biết ai nói với ai, đừng đưa vào bản dịch. Khi nhắc tới người vắng mặt, gọi họ theo vai vế trong bảng. Mục không có "who" thì tự suy ra từ ngữ cảnh và bảng trên.` : 'Tự xác định ai nói với ai để chọn xưng hô, và giữ xưng hô đó suốt cảnh.',
  req.taste?.length ? `Người dùng đã tự sửa các câu sau. Đây là văn phong họ muốn, hãy học theo giọng và cách dùng từ:\n${req.taste.slice(-30).map(([a, b]) => `${a} → ${b}`).join('\n')}` : '',
  req.note ? `Yêu cầu riêng của người dùng, ưu tiên cao: ${req.note}` : '',
].filter(Boolean);
const FIELDS = '"s" là số giây câu hiện trên màn hình: bản dịch nên dưới khoảng 17 ký tự cho mỗi giây, dài hơn thì nói gọn lại. "joke" là ghi chú về câu đùa.';

async function gemini(req: TranslateReq, key: string, signal: AbortSignal, onPart: (at: number, t: string[]) => void, onStatus: (text: string, p: number) => void): Promise<string> {
  const SIZE = 45;
  let at = 0, polish = !!req.polish, note = '';
  const gate = geminiGate(key, req.model, signal, (t) => onStatus(t, at / req.lines.length));
  const base = setting(req);
  const send = async (prompt: string[], rounds?: number) => {
    const text = textOf(await gate.send({ contents: [{ role: 'user', parts: [{ text: prompt.filter(Boolean).join('\n\n') }] }], generationConfig: { responseMimeType: 'application/json', responseSchema: LIST } }, 180000, rounds));
    try { return new Map<number, string>((JSON.parse(text) as any[]).map((x) => [Number(x.i), clean(String(x.t ?? ''))])); } catch { return new Map<number, string>(); }
  };
  const items: Item[] = req.lines.map((t, i) => ({ i, t: clean(t), ...(req.secs?.[i] ? { s: +req.secs[i].toFixed(1) } : {}), ...(req.say?.[i] ?? {}) }));
  let tail: string[] = [];
  const draft = (list: Item[], next: Item[]) => send([
    ...base,
    `Nhiệm vụ: dịch phụ đề sang ${req.toName}. Các câu nối tiếp nhau, hãy đọc cả đoạn trước khi viết.`,
    `Mỗi mục vào phải có đúng một mục ra cùng số i. Không gộp, không tách, không thêm ghi chú. Đặt dấu câu đầy đủ, đúng chỗ ngắt nghỉ khi nói. ${FIELDS}`,
    tail.length ? `Các câu ngay trước đó (chỉ để hiểu ngữ cảnh, không dịch lại):\n${tail.join('\n')}` : '',
    next.length ? `Các câu ngay sau đó (chỉ để hiểu ngữ cảnh, không dịch):\n${next.map((x) => `${x.who ? `[${x.who}] ` : ''}${x.t}`).join('\n')}` : '',
    `Dữ liệu cần dịch:\n${JSON.stringify(list)}`,
  ]);
  const refine = (list: Item[], out: string[]) => send([
    ...base,
    'Nhiệm vụ: biên tập lời thoại. "t" là câu gốc, "nhap" là bản nháp. Đọc thành tiếng cả đoạn "nhap" như diễn viên đang diễn, rồi viết lại những câu: nghe ra mùi dịch, dài dòng, đối đáp không ăn khớp, sai giọng nhân vật, sai xưng hô, sai ý, hoặc câu đùa không buồn cười. Câu đã ổn thì chép lại y nguyên.',
    `Trả đủ mọi mục, đúng số i, t là lời thoại cuối cùng. ${FIELDS}`,
    tail.length ? `Các câu ngay trước đó:\n${tail.join('\n')}` : '',
    `Bản nháp:\n${JSON.stringify(list.map((x, k) => ({ ...x, nhap: out[k] })))}`,
  ], 1);
  for (let i = 0; i < items.length; i += SIZE) {
    at = i;
    const list = items.slice(i, i + SIZE), next = items.slice(i + SIZE, i + SIZE + 8);
    onStatus(`Đang dịch câu ${i + 1} đến ${i + list.length}`, i / items.length);
    const got = await draft(list, next);
    for (let r = 0; r < 2; r++) {
      const missing = list.filter((x) => !got.get(x.i));
      if (!missing.length) break;
      (await draft(missing, [])).forEach((v, k) => got.set(k, v));
    }
    let out = list.map((x) => got.get(x.i) ?? '');
    if (polish && out.some(Boolean)) {
      onStatus(`Đang trau chuốt câu ${i + 1} đến ${i + list.length}`, (i + list.length / 2) / items.length);
      try {
        const better = await refine(list, out);
        out = out.map((t, k) => better.get(list[k].i) || t);
      } catch (e) {
        // Lượt hai chỉ để hay hơn: hỏng thì vẫn giao bản nháp, và thôi không tốn lượt nữa
        if (e instanceof Cancelled) { onPart(i, out); throw e; }
        polish = false; note = ` Từ câu ${i + 1} trở đi chưa được trau chuốt vì Gemini báo lỗi.`;
      }
    }
    onPart(i, out);
    tail = list.slice(-8).map((x, k) => `${x.who ? `[${x.who}] ` : ''}${x.t} => ${out[out.length - Math.min(8, list.length) + k]}`);
  }
  const others = gate.others();
  return (others.length ? `Có lúc ${gate.first} quá tải nên một phần do ${others.join(', ')} dịch.` : '') + note;
}

export interface RephraseReq extends TranslateReq { now: string; before: string[]; after: string[] }
/** Vài cách nói khác cho một câu, để người dùng chọn. */
export async function rephrase(r: RephraseReq, key: string, signal: AbortSignal): Promise<string[]> {
  if (!key) throw new Error('Chưa có API key Gemini. Nhập key trong thẻ Dịch.');
  const gate = geminiGate(key, r.model, signal, () => {});
  const text = textOf(await gate.send({
    contents: [{ role: 'user', parts: [{ text: [
      ...setting(r),
      `Nhiệm vụ: viết 5 cách nói khác nhau rõ rệt cho MỘT câu thoại, xếp từ sát ý đến phóng khoáng. Cả 5 đều phải đúng ý trong ngữ cảnh, đúng xưng hô, và ngắn gọn.`,
      r.before.length ? `Các câu trước:\n${r.before.join('\n')}` : '', r.after.length ? `Các câu sau:\n${r.after.join('\n')}` : '',
      `Câu cần viết: ${JSON.stringify({ t: clean(r.lines[0]), ...(r.secs?.[0] ? { s: r.secs[0] } : {}), ...(r.say?.[0] ?? {}) })}`, `Bản hiện tại, đừng lặp lại: ${r.now}`,
    ].filter(Boolean).join('\n\n') }] }],
    generationConfig: { responseMimeType: 'application/json', responseSchema: { type: 'ARRAY', items: { type: 'STRING' } } },
  }));
  try { return [...new Set((JSON.parse(text) as string[]).map((x) => clean(String(x))).filter((x) => x && x !== r.now))].slice(0, 5); } catch { throw new Error('AI trả kết quả không đọc được. Bấm lại để thử lần nữa.'); }
}

export const translate = async (req: TranslateReq, key: string, signal: AbortSignal, onPart: (at: number, t: string[]) => void, onStatus: (text: string, p: number) => void): Promise<string> => {
  if (req.engine === 'google') { await google(req, signal, onPart); return ''; }
  if (!key) throw new Error('Chưa có API key Gemini. Nhập key trong thẻ Dịch.');
  return gemini(req, key, signal, onPart, onStatus);
};
