import { Cancelled } from './ff';
import { geminiGate, get, OnBusy, sleep, textOf } from './gemini';
import { stillForeign } from '../src/core/units';
import { chunkEnds } from '../src/core/chunk';
import { Accent, styleGuide, Tone } from './style';

export interface TranslateReq {
  engine: 'google' | 'gemini';
  from: string; to: string; toName: string;
  lines: string[];
  model?: string; note?: string;
  /** Bảng nhân vật, và người nói cùng cách xưng hô của từng dòng */
  cast?: string; say?: ({ who: string; say?: string; joke?: string } | null)[];
  tone?: Tone; accent?: Accent; onBusy?: OnBusy;
  /** Hết lượt miễn phí trong ngày thì chờ lượt mới rồi dịch tiếp */
  resume?: boolean;
  /** true: gửi bản nháp đi biên tập thêm một lượt. false: nháp rồi tự sửa ngay trong một lượt */
  polish?: boolean;
  /** Chỉ trau chuốt: bản nháp đang có của từng dòng. keep: dòng đã xong, chỉ để hiểu mạch thoại */
  drafts?: string[]; keep?: boolean[];
  /** Làm bù tự động: Gemini bận thì chờ khoảng một phút rồi thôi */
  quick?: boolean;
  /** Số giây mỗi dòng hiện trên màn hình */
  secs?: number[];
  /** Số giây lặng ngay trước mỗi dòng: để chia nhóm ở chỗ chuyển cảnh */
  gaps?: number[];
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

interface Item { i: number; goc: string; s?: number; who?: string; say?: string; joke?: string }
/** Bản nháp đứng trước lời thoại cuối, để AI tự sửa ngay trong một lượt */
const SELF = { type: 'ARRAY', items: { type: 'OBJECT', propertyOrdering: ['i', 'nhap', 't'], properties: { i: { type: 'INTEGER' }, nhap: { type: 'STRING' }, t: { type: 'STRING' } }, required: ['i', 'nhap', 't'] } };
/** Đọc danh sách trả về. Bị cắt ngang thì vẫn lấy những mục đã viết xong. */
function readList(text: string): Map<number, string> {
  let list: any[] = [];
  try { const j = JSON.parse(text); if (Array.isArray(j)) list = j; } catch {
    for (const m of text.match(/\{(?:[^{}"]|"(?:[^"\\]|\\.)*")*\}/g) ?? []) try { list.push(JSON.parse(m)); } catch { /* mục hỏng */ }
  }
  return new Map(list.map((x) => [Number(x?.i), clean(String(x?.t ?? ''))]));
}
const LIST = { type: 'ARRAY', items: { type: 'OBJECT', properties: { i: { type: 'INTEGER' }, t: { type: 'STRING' } }, required: ['i', 't'] } };

/** Phần chung cho cả dịch, trau chuốt và gợi ý câu khác. */
const setting = (req: TranslateReq) => [
  styleGuide(req.to === 'vi', req.toName, req.tone, req.accent),
  req.brief ? `Về tập phim này: ${req.brief}` : '',
  req.cast ? `${req.cast}\n\nMục nào có "say" thì người nói PHẢI tự xưng và gọi người nghe đúng như vậy khi câu cần đại từ; không đổi giữa chừng, không chêm đại từ khi câu nói tự nhiên không cần. "who" cho biết ai nói với ai, đừng đưa vào bản dịch. Khi nhắc tới người vắng mặt, gọi họ theo vai vế trong bảng. Mục không có "who" thì tự suy ra từ ngữ cảnh và bảng trên.` : 'Tự xác định ai nói với ai để chọn xưng hô, và giữ xưng hô đó suốt cảnh.',
  req.taste?.length ? `Người dùng đã tự sửa các câu sau. Đây là văn phong họ muốn, hãy học theo giọng và cách dùng từ:\n${req.taste.slice(-30).map(([a, b]) => `${a} → ${b}`).join('\n')}` : '',
  req.note ? `Yêu cầu riêng của người dùng, ưu tiên cao: ${req.note}` : '',
].filter(Boolean);
const FIELDS = '"goc" là câu gốc, chỉ để đọc. "s" là số giây câu hiện trên màn hình: bản dịch nên dưới khoảng 17 ký tự cho mỗi giây, dài hơn thì nói gọn lại. "joke" là ghi chú về câu đùa.';

/** rough: dòng nào mới là bản nháp dù người dùng đã chọn trau chuốt */
export type OnPart = (at: number, t: string[], rough?: boolean[]) => void;
async function gemini(req: TranslateReq, key: string, signal: AbortSignal, onPart: OnPart, onStatus: (text: string, p: number) => void): Promise<string> {
  const ends = chunkEnds(req.lines.length, req.gaps);
  let at = 0, polish = !!req.polish, fails = 0;
  /** Dòng đã qua lượt trau chuốt */
  const polished = new Set<number>();
  const gate = geminiGate(key, req.model, signal, (t) => onStatus(t, at / req.lines.length), req.onBusy, req.resume);
  const base = setting(req);
  let refused = '', done = 0;
  /** onItems: gọi dần khi AI viết xong thêm vài mục, không đợi cả nhóm */
  type OnItems = (got: Map<number, string>) => void;
  const live = (f: OnItems) => { let last = 0; return (text: string) => { const now = Date.now(); if (now - last < 350) return; last = now; f(readList(text)); }; };
  const send = async (prompt: string[], schema: object = LIST, rounds?: number, onItems?: OnItems) => {
    const j = await gate.send({ contents: [{ role: 'user', parts: [{ text: prompt.filter(Boolean).join('\n\n') }] }], generationConfig: { responseMimeType: 'application/json', responseSchema: schema } }, 300000, rounds, onItems && live(onItems));
    // Gemini từ chối cả nhóm vì một vài câu: coi như thiếu, rồi hỏi lại theo nhóm nhỏ hơn
    try { return readList(textOf(j)); } catch (e: any) { refused = e.message; return new Map<number, string>(); }
  };
  const items: Item[] = req.lines.map((t, i) => ({ i, goc: clean(t), ...(req.secs?.[i] ? { s: +req.secs[i].toFixed(1) } : {}), ...(req.say?.[i] ?? {}) }));
  let tail: string[] = [];
  /** Kết quả dùng được: có chữ và đúng là tiếng cần dịch */
  const good = (x: Item, t?: string) => !!t && (req.from === req.to || !stillForeign(x.goc, t, req.to));
  const draft = (list: Item[], next: Item[], again = false, self = false, onItems?: OnItems) => send([
    ...base,
    `Nhiệm vụ: dịch phụ đề sang ${req.toName}. Các câu nối tiếp nhau, hãy đọc cả đoạn trước khi viết.`,
    `Mỗi mục vào phải có đúng một mục ra cùng số i. t là bản dịch ${req.toName}, không bao giờ là câu gốc. Không gộp, không tách, không thêm ghi chú. Đặt dấu câu đầy đủ, đúng chỗ ngắt nghỉ khi nói. ${FIELDS}`,
    again ? `Lần trước các câu này bị trả lại nguyên tiếng gốc hoặc bỏ trống. Lần này phải viết hẳn bằng ${req.toName}.` : '',
    tail.length ? `Các câu ngay trước đó (chỉ để hiểu ngữ cảnh, không dịch lại):\n${tail.join('\n')}` : '',
    next.length ? `Các câu ngay sau đó (chỉ để hiểu ngữ cảnh, không dịch):\n${next.map((x) => `${x.who ? `[${x.who}] ` : ''}${x.goc}`).join('\n')}` : '',
    self ? `Với mỗi mục, viết "nhap" trước: bản dịch nháp đủ ý. Rồi đọc "nhap" thành tiếng như diễn viên đang diễn và viết "t": lời thoại cuối cùng, đã sửa mùi dịch, xưng hô, giọng nhân vật và độ dài. Nháp đã ổn thì "t" giống "nhap". Không để trống "t".` : '',
    `Dữ liệu cần dịch:\n${JSON.stringify(list)}`,
  ], self ? SELF : LIST, undefined, onItems);
  const refine = (list: Item[], out: string[], rounds: number | undefined, keep?: boolean[], onItems?: OnItems) => send([
    ...base,
    `Nhiệm vụ: biên tập lời thoại ${req.toName}. "nhap" là bản nháp cần biên tập, "goc" chỉ để đối chiếu ý. Đọc thành tiếng cả đoạn "nhap" như diễn viên đang diễn, rồi viết lại những câu: nghe ra mùi dịch, dài dòng, đối đáp không ăn khớp, sai giọng nhân vật, sai xưng hô, sai ý, hoặc câu đùa không buồn cười. Câu đã ổn thì chép lại y nguyên "nhap". Mục có "nhap" rỗng là câu bị sót: dịch mới từ "goc" cho khớp các câu quanh nó.`,
    keep ? 'Mục có "xong": true là câu đã duyệt, chỉ để đọc cho hiểu mạch thoại: không sửa và không trả về.' : '',
    `Trả đủ mọi mục${keep ? ' còn lại' : ''}, đúng số i, t là lời thoại cuối cùng bằng ${req.toName}, tuyệt đối không trả lại hay sửa "goc". ${FIELDS}`,
    tail.length ? `Các câu ngay trước đó:\n${tail.join('\n')}` : '',
    `Bản nháp:\n${JSON.stringify(list.map((x, k) => ({ ...x, nhap: out[k], ...(keep?.[k] ? { xong: true } : {}) })))}`,
  ], LIST, rounds, onItems);
  if (req.drafts) {
    // Chỉ trau chuốt phần còn nợ. Dòng nào chưa xong thì trả rỗng để giữ nguyên bản đang có.
    for (const [k, end] of ends.entries()) {
      const i = k ? ends[k - 1] : 0, list = items.slice(i, end), keep = list.map((x) => !!req.keep?.[x.i]);
      at = i;
      if (keep.every(Boolean)) { onPart(i, list.map(() => '')); continue; }
      onStatus(`Đang trau chuốt ${keep.filter((x) => !x).length} câu còn nợ`, i / items.length);
      const better = await refine(list, list.map((x) => req.drafts![x.i] ?? ''), req.quick ? 3 : undefined, keep.some(Boolean) ? keep : undefined);
      onPart(i, list.map((x, n) => (!keep[n] && good(x, better.get(x.i)) ? (done++, better.get(x.i)!) : '')));
    }
    if (!done && refused) throw new Error(refused);
    return '';
  }
  for (const [k, end] of ends.entries()) {
    const i = k ? ends[k - 1] : 0, list = items.slice(i, end), next = items.slice(end, end + 12);
    at = i;
    onStatus(`Đang dịch câu ${i + 1} đến ${end}`, i / items.length);
    /** Đưa những câu vừa viết xong lên màn hình ngay. rough: còn chờ trau chuốt */
    const shown = new Map<number, string>();
    const show = (m: Map<number, string>, rough: boolean) => {
      let run: string[] = [], from = 0;
      const push = () => { if (run.length) onPart(from, run, run.map(() => rough)); run = []; };
      for (const x of list) {
        const t = m.get(x.i), mark = t + (rough ? '~' : '');
        if (!good(x, t) || shown.get(x.i) === mark) { push(); continue; }
        shown.set(x.i, mark);
        if (!run.length) from = x.i;
        run.push(t!);
      }
      push();
    };
    const got = await draft(list, next, false, !polish, (m) => show(m, !!req.polish));
    const missing = () => list.filter((x) => !good(x, got.get(x.i)));
    /** Hỏi lại câu thiếu. Thiếu nhiều thì chia nhỏ dần để khoanh vùng câu làm AI bỏ dở. */
    let again = 0;
    const fill = async () => {
      for (; again < 2 && missing().length; again++) {
        const m = missing(), size = m.length <= 40 ? 40 : again ? 30 : 60;
        for (let a = 0; a < m.length; a += size) (await draft(m.slice(a, a + size), [], true)).forEach((v, n) => { if (v) got.set(n, v); });
      }
    };
    // Vẫn chưa ra thì để trống, tính là câu còn thiếu, thay vì giao câu tiếng gốc
    const owed = () => list.map((x) => !!req.polish && !polished.has(x.i));
    const result = () => list.map((x) => (good(x, got.get(x.i)) ? got.get(x.i)! : ''));
    try {
    // Thiếu ít thì để lượt trau chuốt vá luôn, khỏi tốn lượt riêng
    if (!polish || missing().length > list.length / 4) await fill();
    if (polish && missing().length < list.length) {
      onStatus(`Đang trau chuốt câu ${i + 1} đến ${end}`, (i + list.length / 2) / items.length);
      try {
        show(got, true);
        const take = (m: Map<number, string>) => { for (const x of list) { const b = m.get(x.i); if (good(x, b)) { got.set(x.i, b!); polished.add(x.i); } } };
        take(await refine(list, result(), req.onBusy === 'wait' ? 5 : 2, undefined, (m) => { take(m); show(m, false); }));
        fails = 0;
      } catch (e) {
        // Lượt hai chỉ để hay hơn: hỏng thì vẫn giao bản nháp và ghi nợ để trau chuốt bù sau; hỏng hai lần liền thì thôi, khỏi tốn lượt
        if (e instanceof Cancelled) throw e;
        if (++fails >= 2) polish = false;
      }
      if (missing().length) await fill();
    }
    } catch (e) { if (got.size) onPart(i, result(), owed()); throw e; } // dừng giữa chừng vẫn giao phần đã có
    const out = result();
    done += out.filter(Boolean).length;
    onPart(i, out, owed());
    tail = list.map((x, n) => `${x.who ? `[${x.who}] ` : ''}${x.goc} => ${out[n]}`).slice(-12);
  }
  if (!done && refused) throw new Error(refused);
  const others = gate.others();
  return (others.length ? `Có lúc ${gate.first} quá tải hoặc hết lượt nên một phần do ${others.join(', ')} dịch, văn phong có thể kém hơn.` : '');
}

export interface RephraseReq extends TranslateReq { now: string; before: string[]; after: string[] }
/** Vài cách nói khác cho một câu, để người dùng chọn. */
export async function rephrase(r: RephraseReq, key: string, signal: AbortSignal): Promise<string[]> {
  if (!key) throw new Error('Chưa có API key Gemini. Nhập key trong thẻ Dịch.');
  const gate = geminiGate(key, r.model, signal, () => {}, r.onBusy === 'wait' ? 'wait' : 'switch');
  const text = textOf(await gate.send({
    contents: [{ role: 'user', parts: [{ text: [
      ...setting(r),
      `Nhiệm vụ: viết 5 cách nói khác nhau rõ rệt cho MỘT câu thoại, xếp từ sát ý đến phóng khoáng. Cả 5 đều phải đúng ý trong ngữ cảnh, đúng xưng hô, và ngắn gọn.`,
      r.before.length ? `Các câu trước:\n${r.before.join('\n')}` : '', r.after.length ? `Các câu sau:\n${r.after.join('\n')}` : '',
      `Câu cần viết: ${JSON.stringify({ goc: clean(r.lines[0]), ...(r.secs?.[0] ? { s: r.secs[0] } : {}), ...(r.say?.[0] ?? {}) })}`, `Bản hiện tại, đừng lặp lại: ${r.now}`,
    ].filter(Boolean).join('\n\n') }] }],
    generationConfig: { responseMimeType: 'application/json', responseSchema: { type: 'ARRAY', items: { type: 'STRING' } } },
  }));
  try { return [...new Set((JSON.parse(text) as string[]).map((x) => clean(String(x))).filter((x) => x && x !== r.now))].slice(0, 5); } catch { throw new Error('AI trả kết quả không đọc được. Bấm lại để thử lần nữa.'); }
}

export const translate = async (req: TranslateReq, key: string, signal: AbortSignal, onPart: OnPart, onStatus: (text: string, p: number) => void): Promise<string> => {
  if (req.engine === 'google') { await google(req, signal, onPart); return ''; }
  if (!key) throw new Error('Chưa có API key Gemini. Nhập key trong thẻ Dịch.');
  return gemini(req, key, signal, onPart, onStatus);
};
