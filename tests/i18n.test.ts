import { afterEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import { setLang, tr, tx } from '../src/core/i18n';
import { EN, EN_BACK } from '../src/core/en';
afterEach(() => setLang('vi'));
const read = (dir: string) => fs.readdirSync(dir).filter((f) => /\.tsx?$/.test(f)).map((f) => fs.readFileSync(`${dir}/${f}`, 'utf8')).join('\n');

describe('Tiếng Anh', () => {
  it('mọi chữ tx("...") trong giao diện đều có bản tiếng Anh', () => {
    const miss = [...read('src/ui').matchAll(/tx\('((?:[^'\\]|\\.)*)'\)/g)].map((m) => m[1].replace(/\\n/g, '\n').replace(/\\'/g, "'").trim()).filter((k) => EN[k] == null && EN_BACK[k] == null);
    expect(miss).toEqual([]);
  });
  it('giao diện không còn chữ tiếng Việt nào chưa bọc', () => {
    const left: string[] = [];
    for (const f of fs.readdirSync('src/ui').filter((x) => /\.tsx?$/.test(x))) {
      const code = fs.readFileSync(`src/ui/${f}`, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '').replace(/ \/\/ .*$/gm, '').replace(/export const LANGS.*|const WORDS.*|const sample = .*|.*getLang() === 'en' \? '.*|export const LangButton.*|\/\^Lượt nghe kỹ\/.*/g, '').replace(/<span>(Phụ|Đề)<\/span>/g, '').replace(/'nữ'/g, '');
      for (const l of code.split('\n')) { const x = l.replace(/tx\('(?:[^'\\]|\\.)*'\)/g, '').replace(/tx`[^`]*`/g, ''); if (/[ạảãàáâậầấẩẫăắằặẳẵóòọõỏôộổỗồốơờớợởỡéèẻẹẽêếềệểễúùụủũưựữửừứíìịỉĩýỳỷỵỹđĐ]/.test(x) && !/tx`/.test(l) && !/getLang\(\) === '(en|vi)'/.test(l)) left.push(f + ': ' + x.trim().slice(0, 120)); }
    }
    expect(left).toEqual([]);
  });
  it('số chỗ điền khớp giữa hai thứ tiếng', () => {
    const holes = (s: string) => [...new Set([...s.matchAll(/\{(\d)/g)].map((m) => m[1]))].sort().join();
    for (const [k, v] of [...Object.entries(EN), ...Object.entries(EN_BACK)]) expect(holes(v), k).toBe(holes(k));
  });
  it('điền số, số ít số nhiều, giữ khoảng trắng', () => {
    const n = 5; expect(tx`Đã nạp ${n} câu gốc.`).toBe('Đã nạp 5 câu gốc.');
    setLang('en'); expect(tx`Đã nạp ${n} câu gốc.`).toBe('Loaded 5 original lines.'); expect(tx`Đã nạp ${1} câu gốc.`).toBe('Loaded 1 original line.'); expect(tx(' (chưa lưu)')).toBe(' (unsaved)'); expect(tx`Cả tập tốn khoảng ${3} lượt gọi Gemini${false && 'x'}.`).toBe('The whole episode takes about 3 Gemini requests.');
  });
  it('dịch thông báo đã ghép sẵn từ phần nền', () => {
    setLang('en');
    expect(tr('Key Gemini đã hết lượt miễn phí của hôm nay cho gemini-3.7-flash. Phần đã dịch vẫn được giữ. Có lượt mới sau 2 giờ 5 phút nữa (khoảng 15:00); hoặc cho phép đổi model, hoặc bật thanh toán cho key, hoặc chuyển sang Google Dịch.')).toBe('The free Gemini quota for today is used up for gemini-3.7-flash. Finished lines are kept. It resets in 2 h 5 min (around 15:00). You can also allow switching models, turn on billing for the key, or switch to Google Translate.');
    expect(tr('Mọi model Gemini vẫn quá tải sau nhiều lần thử. Phần đã dịch vẫn được giữ: lát nữa bấm dịch tiếp, hoặc chuyển sang Google Dịch.')).toBe('Every Gemini model is still overloaded after several tries. Finished lines are kept: continue later, or switch to Google Translate.');
    expect(tr('gemini-3.7-flash đang quá tải, thử model khác')).toBe('gemini-3.7-flash is overloaded, trying another model'); expect(tr('Đang tải mô hình nghe, 12/640 MB')).toBe('Downloading speech model, 12/640 MB');
    expect(tr('Một câu lạ')).toBe('Một câu lạ'); setLang('vi'); expect(tr('Đang nghe')).toBe('Đang nghe');
  });
  it('mọi lỗi và tiến độ của phần nền đều dịch được', () => {
    const code = read('electron') + read('src/core').replace(/export const EN[\s\S]*/, ''), miss: string[] = [];
    setLang('en');
    for (const m of code.matchAll(/(?:new Error|onStatus|onP|onStage|stage)\(\s*(['`])((?:(?!\1)[^\\]|\\.)*)\1/g)) { const s = m[2].replace(/\$\{(?:[^{}]|\{[^{}]*\})*\}/g, '7'); if (!/\$\{/.test(s) && !/ \? '/.test(m[2]) && /[À-ỹĐđ]/.test(s) && tr(s) === s) miss.push(m[2]); }
    expect(miss).toEqual([]);
  });
});
