import { EN, EN_BACK } from './en';

export type Lang = 'vi' | 'en';
/** Đã chọn thì theo lựa chọn. Người đang dùng bản cũ giữ tiếng Việt; máy mới thì theo ngôn ngữ của Windows. */
function initial(): Lang {
  if (typeof window === 'undefined') return 'vi';
  try {
    const v = localStorage.getItem('lang');
    if (v === 'vi' || v === 'en') return v;
    if (['engine', 'to', 'tone', 'model', 'asrLang', 'castMedia'].some((k) => localStorage.getItem(k) != null)) return 'vi';
  } catch { /* theo máy */ }
  return /^vi\b/i.test(navigator.language) ? 'vi' : 'en';
}
let lang: Lang = initial();
export const setLang = (l: Lang) => { lang = l; };
export const getLang = () => lang;

/** Điền số vào câu. "{0|line|lines}" ra "1 line" hoặc "5 lines". */
const fill = (s: string, v: unknown[]) => s.replace(/\{(\d)(?:\|([^|}]*)\|([^}]*))?\}/g, (_, i, one, many) => {
  const x = v[+i];
  return one == null ? show(x) : `${show(x)} ${String(x) === '1' ? one : many}`;
});
/** Phần tùy điều kiện trong câu (a && b) có thể ra false: coi như trống. */
const show = (x: unknown) => (x == null || x === false || x === true ? '' : String(x));
const look = (k: string) => {
  const m = /^(\s*)([\s\S]*?)(\s*)$/.exec(k)!, e = EN[m[2]] ?? EN_BACK[m[2]];
  return e == null ? null : m[1] + e + m[3];
};
/** Chữ trên giao diện, viết bằng tiếng Việt ngay trong code: tx('Mở') hoặc tx`Đã nạp ${n} câu gốc.` Bản tiếng Anh nằm ở en.ts. */
export function tx(s: string | TemplateStringsArray, ...v: unknown[]): string {
  if (typeof s === 'string') return lang === 'vi' ? s : look(s) ?? s;
  const key = s.reduce((a, x, i) => a + (i ? `{${i - 1}}` : '') + x, '');
  return fill(lang === 'vi' ? key : look(key) ?? key, v);
}

let rules: [RegExp, string][] | null = null;
/** Dịch một thông báo đã ghép sẵn, đến từ phần nền: lỗi, tiến độ. Không nhận ra thì giữ nguyên. */
export function tr(s: string): string {
  if (lang === 'vi' || !s) return s;
  const e = look(s);
  if (e != null) return e;
  rules ??= Object.entries(EN_BACK).filter(([k]) => /\{\d\}/.test(k)).sort((a, b) => b[0].replace(/\{\d\}/g, '').length - a[0].replace(/\{\d\}/g, '').length).map(([k, v]) => {
    const short = /^\{0\}\s\S+(\s\{1\}\s\S+)?$/.test(k); // "5 phút": chỉ khớp khi chỗ trống là số
    return [new RegExp('^' + k.split(/\{\d\}/).map((x) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join(short ? '([\\d.,]+)' : '([\\s\\S]*?)') + '$'), v];
  });
  for (const [r, v] of rules) { const m = r.exec(s.trim()); if (m) return /^\s*/.exec(s)![0] + fill(v, m.slice(1).map((x) => tr(x))) + /\s*$/.exec(s)![0]; }
  return s;
}
