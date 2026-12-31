import { promises as fs } from 'node:fs';
import path from 'node:path';
import { run } from './ff';
import { geminiGate, OnBusy, textOf } from './gemini';
import type { Scan } from '../src/core/cast';

export interface CastReq {
  /** null: chỉ đọc lời thoại, không gửi hình và tiếng */
  video: string | null;
  from: number; to: number;
  lines: { i: number; start: number; end: number; text: string }[];
  chars: { name: string; img?: string; voice?: string }[];
  /** Câu người dùng đã xác nhận người nói, nằm trong đoạn này */
  known: { start: number; end: number; text: string; who: string }[];
  table: string; before: string[];
  /** Giao diện tiếng Anh: mô tả nhân vật viết bằng tiếng Anh */
  en?: boolean;
  toName: string; vi: boolean; note?: string; model?: string; onBusy?: OnBusy; resume?: boolean;
}
const clock = (ms: number) => { const s = Math.max(0, Math.floor(ms / 1000)); return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`; };
const S = { type: 'STRING' }, I = { type: 'INTEGER' };
const SCHEMA = {
  type: 'OBJECT', propertyOrdering: ['characters', 'lines', 'pairs', 'brief', 'jokes', 'terms'], required: ['characters', 'lines', 'pairs', 'brief'],
  properties: {
    characters: { type: 'ARRAY', items: { type: 'OBJECT', propertyOrdering: ['name', 'vi', 'gender', 'about', 'at', 'box'], properties: { name: S, vi: S, gender: { type: 'STRING', enum: ['nam', 'nữ', 'không rõ'] }, about: S, at: S, box: { type: 'ARRAY', items: I } }, required: ['name', 'gender', 'about'] } },
    lines: { type: 'ARRAY', items: { type: 'OBJECT', properties: { i: I, from: S, to: S, sure: { type: 'BOOLEAN' } }, required: ['i', 'from', 'to', 'sure'] } },
    brief: S, jokes: { type: 'ARRAY', items: { type: 'OBJECT', properties: { i: I, why: S }, required: ['i', 'why'] } }, terms: { type: 'ARRAY', items: { type: 'OBJECT', properties: { src: S, vi: S }, required: ['src', 'vi'] } },
    pairs: { type: 'ARRAY', items: { type: 'OBJECT', properties: { from: S, to: S, self: S, call: S }, required: ['from', 'to', 'self', 'call'] } },
  },
};

export async function scanCast(r: CastReq, key: string, tmp: string, signal: AbortSignal, onP: (label: string, p: number | null) => void): Promise<Scan> {
  if (!key) throw new Error('Chưa có API key Gemini. Nhập key trong thẻ Dịch.');
  const base = Math.max(0, r.from - 1000), len = r.to + 1000 - base, parts: any[] = [];
  let seen = false;
  if (r.video) {
    // Bản thu nhỏ 2 hình mỗi giây kèm tiếng: đủ nhận mặt và giọng, khoảng vài MB
    const f = path.join(tmp, `xem-${base}.mp4`);
    for (const [h, crf] of [[360, 30], [240, 36]]) {
      await run(['-v', 'error', '-y', '-progress', 'pipe:1', '-ss', (base / 1000).toFixed(3), '-i', r.video, '-t', (len / 1000).toFixed(3), '-map', '0:v:0', '-map', '0:a:0?', '-sn', '-dn',
        '-vf', `fps=2,scale=-2:${h},format=yuv420p`, '-c:v', 'libx264', '-preset', 'veryfast', '-crf', String(crf), '-c:a', 'aac', '-ac', '1', '-ar', '16000', '-b:a', '32k', '-movflags', '+faststart', f], {
        signal, onOut: (b) => { const m = /out_time_us=(\d+)/.exec(b.toString()); if (m) onP('Thu nhỏ video cho AI xem', Math.min(1, +m[1] / 1000 / len)); },
      });
      if ((await fs.stat(f)).size < 13e6) break;
    }
    const data = await fs.readFile(f);
    await fs.rm(f, { force: true });
    if (data.length < 14e6) { parts.push({ inlineData: { mimeType: 'video/mp4', data: data.toString('base64') } }); seen = true; }
  }
  if (seen) for (const c of r.chars) {
    const m = /^data:(image\/\w+);base64,(.+)$/.exec(c.img ?? '');
    if (m) parts.push({ text: `Ảnh nhân vật "${c.name}":` }, { inlineData: { mimeType: m[1], data: m[2] } });
    const v = /^data:(audio\/\w+);base64,(.+)$/.exec(c.voice ?? '');
    if (v) parts.push({ text: `Giọng mẫu của "${c.name}", lấy từ tập khác hoặc cảnh khác:` }, { inlineData: { mimeType: v[1], data: v[2] } });
  }
  parts.push({ text: [
    `Bạn chuẩn bị dữ liệu để dịch phụ đề phim sang ${r.toName}. Việc cần làm: xác định mỗi câu thoại do ai nói và nói với ai.`,
    seen ? 'Có video thu nhỏ kèm tiếng của đoạn này. Với từng câu, nghe giọng tại đúng mốc giờ và so với giọng mẫu của các nhân vật, xem miệng ai cử động, ai đang ở trong cảnh, đối chiếu ảnh nhân vật và nội dung lời thoại. Người nói có thể không có trong hình: khi đó tin vào giọng. Mốc giờ của các câu tính theo video này.' : 'Chỉ có lời thoại. Suy ra từ nội dung, cách gọi tên và mạch đối đáp.',
    r.table ? `Bảng nhân vật và xưng hô đã có, phải dùng đúng các tên này:\n${r.table}` : 'Chưa có bảng nhân vật nào.',
    r.note ? `Ghi chú của người dùng về phim: ${r.note}` : '',
    [
      'characters: chỉ liệt kê nhân vật có nói hoặc được nói tới trực tiếp mà CHƯA có trong bảng. name là tên trong phim; chưa biết tên thì gọi bằng đặc điểm ngắn gọn, ví dụ "Bà bán cá". Đừng thêm người đã có dưới tên khác.',
      'about: một câu ngắn về tuổi, vai vế, tính cách, giọng điệu, liên quan tới cách xưng hô.', seen ? 'at: mốc MM:SS nhân vật hiện rõ mặt nhất trong video. box: khung bao khuôn mặt và vai tại mốc đó, dạng [ymin, xmin, ymax, xmax] theo thang 0-1000.' : '',
    ].filter(Boolean).join('\n'),
    r.known.length ? `Các câu người dùng đã xác nhận đúng người nói. Dùng giọng ở những mốc này làm chuẩn để nhận các câu khác:\n${r.known.map((l) => `[${clock(l.start - base)}-${clock(l.end - base)}] ${l.who}: ${l.text}`).join('\n')}` : '',
    'lines: mỗi câu đúng một mục, cùng số i. from và to là tên nhân vật. to là "nhóm" nếu nói với nhiều người. Không chắc, là tiếng người dẫn chuyện, bài hát, hoặc một mục có hai người nói thì ghi "?". Đừng đoán bừa. sure là true chỉ khi nghe rõ giọng hoặc thấy rõ người đó đang nói, và không ai nói chồng lên.',
    r.vi ? 'pairs: với mọi cặp có nói chuyện mà bảng chưa có, cho cả hai chiều. self là từ người nói tự xưng, call là từ gọi người nghe, bằng tiếng Việt (ví dụ con và thầy, em và anh, tớ và cậu, ta và ngươi). Chọn theo tuổi, vai vế, mức thân thiết và không khí của phim. Hai chiều xét riêng: A xưng con gọi thầy thì B xưng thầy gọi con; nhưng tôi, tớ, tao, ta chỉ để tự xưng, còn cậu, bạn, mày, ngươi chỉ để gọi, nên có thể là A xưng tôi gọi cậu, B xưng tôi gọi ông. Chỉ dùng mày tao khi quan hệ thật sự suồng sã hoặc thù địch.'
      : `pairs: với mọi cặp có nói chuyện mà bảng chưa có, cho cả hai chiều. self là cách người nói tự xưng, call là cách gọi người nghe trong ${r.toName}, đúng mức trang trọng hay thân mật.`,
    [
      `brief: 2 đến 4 câu tiếng Việt cho người dịch: chuyện gì xảy ra, không khí (hài lố, nhẹ nhàng, căng thẳng...), giọng riêng của các nhân vật chính.`,
      'jokes: những câu là trò đùa, chơi chữ, nói mỉa, nhại, hoặc nhắc lại câu đùa trước. why giải thích ngắn vì sao buồn cười và nên giữ điều gì khi dịch.',
      `terms: tên món, địa danh, chiêu thức, biệt danh, câu cửa miệng lặp lại nhiều lần mà bảng chưa có. vi là cách dịch sang ${r.toName} nên dùng thống nhất. Tên người thường thì bỏ qua.`,
    ].join('\n'),
    r.en ? 'Người dùng đọc tiếng Anh: viết about, brief, why và các tên gọi bằng đặc điểm bằng tiếng Anh.' : '',
    r.before.length ? `Các câu ngay trước đoạn này:\n${r.before.join('\n')}` : '',
    `Các câu cần xác định:\n${r.lines.map((l) => `${l.i} [${clock(l.start - base)}-${clock(l.end - base)}] ${l.text}`).join('\n')}`,
  ].filter(Boolean).join('\n\n') });
  const gate = geminiGate(key, r.model, signal, (t) => onP(t, null), r.onBusy, r.resume);
  onP(seen ? 'AI đang xem và nhận diện người nói' : 'AI đang đọc lời thoại để nhận diện người nói', null);
  for (let k = 0; ; k++) {
    const j = await gate.send({ contents: [{ role: 'user', parts }], generationConfig: { responseMimeType: 'application/json', responseSchema: SCHEMA } }, 300000);
    try {
      const out = JSON.parse(textOf(j)) as Scan;
      if (!Array.isArray(out.lines)) throw new Error('thiếu lines');
      // Đổi mốc trong bản thu nhỏ về mốc của video
      out.characters = (out.characters ?? []).map((c) => { const m = /^(\d+):(\d+)/.exec(c.at ?? ''); return { ...c, at: m && seen ? String(base + (+m[1] * 60 + +m[2]) * 1000) : undefined }; });
      return out;
    } catch (e: any) { if (k) throw new Error(`AI trả kết quả nhận diện không đọc được (${e.message}). Bấm lại để thử lần nữa.`); }
  }
}
