import { Cue, FitOptions, newId } from './types';
import { breakLines } from './fit';

const TIME = /(?:(\d{1,3}):)?(\d{1,2}):(\d{1,2})(?:[.,](\d{1,3}))?/;

export function parseTime(s: string): number | null {
  const m = TIME.exec(s.trim());
  if (!m) return null;
  const frac = (m[4] ?? '0').padEnd(3, '0');
  return (+(m[1] ?? 0) * 3600 + +m[2] * 60 + +m[3]) * 1000 + +frac;
}

export function formatTime(ms: number, sep = ','): string {
  const t = Math.max(0, Math.round(ms));
  const p = (n: number, w = 2) => String(n).padStart(w, '0');
  return `${p(Math.floor(t / 3600000))}:${p(Math.floor(t / 60000) % 60)}:${p(Math.floor(t / 1000) % 60)}${sep}${p(t % 1000, 3)}`;
}

function cleanText(s: string): string {
  return s
    .replace(/\{\\[^}]*\}/g, '')
    .replace(/<\/?(?:i|b|u|s|c|v|font|ruby|rt|lang)\b[^>]*>/gi, '')
    .replace(/<\d[\d:.]*>/g, '')
    .replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&')
    .split('\n').map((l) => l.trim()).filter(Boolean).join('\n');
}

function parseAss(body: string): Cue[] {
  const out: Cue[] = [];
  let fmt = ['layer', 'start', 'end', 'style', 'name', 'marginl', 'marginr', 'marginv', 'effect', 'text'];
  let inEvents = false;
  for (const line of body.split('\n')) {
    if (/^\[/.test(line)) inEvents = /^\[events\]/i.test(line);
    if (!inEvents) continue;
    if (/^format:/i.test(line)) fmt = line.slice(7).split(',').map((s) => s.trim().toLowerCase());
    if (!/^dialogue:/i.test(line)) continue;
    const parts = line.slice(9).split(',');
    const f = [...parts.slice(0, fmt.length - 1), parts.slice(fmt.length - 1).join(',')];
    const start = parseTime(f[fmt.indexOf('start')] ?? '');
    const end = parseTime(f[fmt.indexOf('end')] ?? '');
    const raw = f[fmt.indexOf('text')] ?? '';
    if (/\\p[1-9]/.test(raw)) continue; // hình vẽ, không phải chữ
    const text = cleanText(raw.replace(/\\N/gi, '\n').replace(/\\h/g, ' '));
    if (start != null && end != null && text) out.push({ id: newId(), start, end, text });
  }
  return out;
}

/** Đọc SRT, VTT hoặc ASS/SSA. Chịu được file thiếu số thứ tự, thiếu dòng trống, CRLF, BOM. */
export function parseSubtitles(raw: string): Cue[] {
  const body = raw.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  let cues: Cue[];
  if (/^\[(script info|events)\]/im.test(body)) cues = parseAss(body);
  else {
    const lines = body.split('\n');
    cues = [];
    let cur: { start: number; end: number; lines: string[] } | null = null;
    const push = () => {
      if (!cur) return;
      const text = cleanText(cur.lines.join('\n'));
      if (text) cues.push({ id: newId(), start: cur.start, end: cur.end, text });
      cur = null;
    };
    for (let i = 0; i < lines.length; i++) {
      const m = /^\s*(\S+)\s*-->\s*(\S+)/.exec(lines[i]);
      const start = m && parseTime(m[1]);
      const end = m && parseTime(m[2]);
      if (m && start != null && end != null) {
        // Số thứ tự của câu này có thể đã bị gom nhầm vào câu trước
        if (cur && /^\s*\d+\s*$/.test(lines[i - 1] ?? '')) (cur as { lines: string[] }).lines.pop();
        push();
        cur = { start, end: Math.max(end, start + 1), lines: [] };
      } else if (cur) (cur as { lines: string[] }).lines.push(lines[i]);
    }
    push();
  }
  return cues.sort((a, b) => a.start - b.start || a.end - b.end);
}

export function toSrt(cues: Pick<Cue, 'start' | 'end' | 'text'>[], lines?: Pick<FitOptions, 'maxLine' | 'maxLines'>): string {
  return cues
    .map((c, i) => `${i + 1}\n${formatTime(c.start)} --> ${formatTime(c.end)}\n${lines ? breakLines(c.text, lines).join('\n') : c.text.replace(/\n{2,}/g, '\n')}\n`)
    .join('\n');
}

/** SRT song ngữ: chia theo từng khoảng mà cặp (gốc, dịch) không đổi. */
export function toBilingualSrt(src: Cue[], dst: Cue[], srcAbove: boolean, lines?: Pick<FitOptions, 'maxLine' | 'maxLines'>): string {
  const out: { start: number; end: number; text: string }[] = [];
  const points = [...new Set([...src, ...dst].flatMap((c) => [c.start, c.end]))].sort((a, b) => a - b);
  const at = (list: Cue[], t: number) => list.filter((c) => c.start <= t && c.end > t).map((c) => (lines ? breakLines(c.text, lines).join('\n') : c.text)).join('\n');
  for (let i = 0; i + 1 < points.length; i++) {
    const s = at(src, points[i]), d = at(dst, points[i]);
    const text = (srcAbove ? [s, d] : [d, s]).filter(Boolean).join('\n');
    if (!text) continue;
    const last = out[out.length - 1];
    if (last && last.text === text && last.end === points[i]) last.end = points[i + 1];
    else out.push({ start: points[i], end: points[i + 1], text });
  }
  return toSrt(out);
}
