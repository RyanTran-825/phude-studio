import { Cue } from './types';
import { norm, relOf, Series, sayOf, charOf } from './cast';

/** Máy tự soi bản dịch tiếng Việt: những lỗi chắc chắn nhận ra được mà không cần AI. Kết quả gửi kèm ở lượt trau chuốt. */
export interface Hint { secs?: number; /** Xưng và gọi theo bảng; free: cặp có ngoại lệ nên không xét */ self?: string; call?: string; free?: boolean; terms?: { src: string; vi: string }[] }

/** Khung câu bê nguyên từ tiếng Anh. */
const STIFF: [RegExp, string][] = [
  [/(^|[.!?…]\s*)bạn có thể(?!\p{L})/iu, 'Bạn có thể'], [/tôi nghĩ rằng/iu, 'tôi nghĩ rằng'], [/(^|[.!?…]\s*)đó là một/iu, 'Đó là một'], [/làm thế nào mà/iu, 'làm thế nào mà'], [/(?<!\p{L})một cách \p{L}+/iu, 'một cách ...'],
  [/điều đó/iu, 'điều đó'], [/tôi không thể tin (được )?(rằng|là)?/iu, 'tôi không thể tin'], [/bạn đang làm gì/iu, 'bạn đang làm gì'], [/những gì (mà )?(tôi|bạn|anh|cô)/iu, 'những gì tôi/bạn'], [/có vẻ như là/iu, 'có vẻ như là'], [/hãy để (tôi|tớ|mình)/iu, 'hãy để tôi'], [/của (chúng )?(tôi|bạn) .*của (chúng )?(tôi|bạn)/iu, 'của tôi ... của tôi'],
];
/** Chỉ những từ gần như luôn là đại từ. Bỏ "bạn", "mình", "anh", "ông"... vì còn nhiều nghĩa khác. */
const SELF = ['tôi', 'tớ', 'tao', 'tui'], CALL = ['mày', 'cậu', 'ngươi'];
const has = (t: string, w: string) => new RegExp(`(?<![\\p{L}\\p{M}])${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\p{M}])`, 'iu').test(t);

export function inspect(goc: string, t: string, h: Hint = {}): string[] {
  const out: string[] = [], text = t.normalize('NFC');
  for (const [r, name] of STIFF) if (r.test(text)) { out.push(`mùi dịch: "${name}"`); break; }
  if (!h.free && h.self && h.call) {
    const mine = [h.self, h.call].map((x) => x.normalize('NFC').toLowerCase()), allowed = (w: string) => mine.some((m) => has(m, w));
    const odd = [...SELF, ...CALL].find((w) => has(text, w) && !allowed(w));
    if (odd) out.push(`xưng hô: có "${odd}" trong khi bảng là xưng "${h.self}", gọi "${h.call}"`);
  }
  for (const x of h.terms ?? []) if (x.src && x.vi && ` ${norm(goc)} `.includes(` ${norm(x.src)} `) && !norm(text).includes(norm(x.vi))) { out.push(`từ riêng: "${x.src}" phải là "${x.vi}"`); break; }
  const cps = t.length / Math.max(0.4, h.secs ?? 99);
  if (cps > 22 && t.length > 24) out.push(`quá dài, ${Math.round(cps)} ký tự/giây`);
  return out;
}
/** Câu cửa miệng dùng quá tay: từ mở đầu lặp lại ở nhiều câu trong nhóm. */
export function worn(lines: string[]): { word: string; n: number }[] {
  const m = new Map<string, number>();
  for (const l of lines) { const w = /^[\s\-–"“]*([\p{L}\p{M}]+)[,!… ]/u.exec(l.normalize('NFC'))?.[1].toLowerCase(); if (w && OPEN.has(w)) m.set(w, (m.get(w) ?? 0) + 1); }
  return [...m].filter(([, n]) => n >= 4 && n > lines.length * 0.08).map(([word, n]) => ({ word, n })).sort((a, b) => b.n - a.n);
}
const OPEN = new Set(['ủa', 'trời', 'ôi', 'ơ', 'ơi', 'này', 'nè', 'ê', 'úi', 'á', 'ối', 'chà', 'hả', 'thôi', 'ồ', 'vãi', 'má', 'đấy', 'đó']);

/** Xưng hô của một câu theo bảng, ở dạng máy soi được. */
export function hintOf(s: Series | undefined, c: Cue | undefined): Hint {
  const r = s && c && charOf(s, c.who) ? relOf(s, c.who, c.to) : undefined;
  return { terms: s?.terms, ...(r ? { self: r.self, call: r.call, free: !!r.note } : {}) };
}
export const pairText = (s: Series, c: Cue) => { const y = sayOf(s, c); return y?.say ? `${y.who}: ${y.say}` : ''; };
