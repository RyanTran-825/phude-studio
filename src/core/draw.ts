import { Cue, StyleSet, TextStyle } from './types';
import { activeAt } from './timing';

/** Một hàm vẽ duy nhất cho cả khung xem trước lẫn video xuất ra, nên hai bên luôn giống nhau. */
export interface Block { text: string; style: TextStyle }
export interface Box { x: number; y: number; w: number; h: number }
type Ctx = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

const rgba = (hex: string, a: number) => {
  const v = parseInt(hex.replace('#', ''), 16);
  return `rgba(${(v >> 16) & 255},${(v >> 8) & 255},${v & 255},${a})`;
};

export const fontOf = (s: TextStyle, px: number) =>
  `${s.italic ? 'italic ' : ''}${s.bold ? 700 : 400} ${px}px "${s.fontFamily}", "Be Vietnam Pro", "Segoe UI", sans-serif`;

export function blocksAt(src: Cue[], dst: Cue[], style: StyleSet, t: number): Block[] {
  const pick = (list: Cue[], s: TextStyle): Block[] => {
    const text = activeAt(list, t).map((c) => c.text).join('\n').trim();
    return text ? [{ text, style: s }] : [];
  };
  const s = style.show === 'dst' ? [] : pick(src, style.show === 'src' ? style.dst : style.src);
  const d = style.show === 'src' ? [] : pick(dst, style.dst);
  return style.srcPosition === 'above' ? [...s, ...d] : [...d, ...s];
}

function wrap(ctx: Ctx, text: string, max: number): string[] {
  const out: string[] = [];
  for (const raw of text.split('\n')) {
    const spaced = raw.includes(' ');
    const words = spaced ? raw.split(/ +/) : [...raw];
    const glue = spaced ? ' ' : '';
    const fit = (limit: number) => {
      const lines: string[] = [];
      let line = '';
      for (const w of words) {
        const next = line ? line + glue + w : w;
        if (line && ctx.measureText(next).width > limit) { lines.push(line); line = w; } else line = next;
      }
      return [...lines, line];
    };
    let lines = fit(max);
    if (lines.length > 1) {
      // Thu hẹp dần để các dòng cân nhau, tránh dòng cuối lẻ một chữ
      let lo = max / lines.length, hi = max;
      for (let k = 0; k < 8; k++) {
        const mid = (lo + hi) / 2, l = fit(mid);
        if (l.length > lines.length || l.some((x) => ctx.measureText(x).width > mid + 0.5)) lo = mid; else hi = mid;
      }
      lines = fit(hi);
    }
    out.push(...lines);
  }
  return out;
}

/** Vẽ (hoặc chỉ đo khi dry = true) các khối phụ đề lên khung W×H. Trả về vùng bao quanh. */
export function drawBlocks(ctx: Ctx, blocks: Block[], style: StyleSet, W: number, H: number, dry = false): Box | null {
  if (!blocks.length) return null;
  const k = Math.min(W, H) / 1080;
  const maxW = W * style.maxWidth;
  const laid = blocks.map(({ text, style: s }) => {
    const px = s.fontSize * k;
    ctx.font = fontOf(s, px);
    ctx.letterSpacing = `${s.letterSpacing * k}px`;
    const lines = wrap(ctx, s.uppercase ? text.toLocaleUpperCase('vi') : text, maxW);
    const widths = lines.map((l) => ctx.measureText(l).width - s.letterSpacing * k);
    const lh = px * s.lineHeight;
    const padY = s.bgMode === 'none' ? 0 : s.bgPadY * k;
    return { s, px, lines, widths, lh, padY, w: Math.max(...widths), h: lines.length * lh + padY * 2 };
  });
  const gap = style.gap * k;
  const totalH = laid.reduce((a, b) => a + b.h, 0) + gap * (laid.length - 1);
  let y = style.y * H - totalH;
  const blockW = Math.max(...laid.map((b) => b.w));
  const cx = style.x * W;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;

  for (const b of laid) {
    const { s, px, lines, widths, lh, padY } = b;
    ctx.font = fontOf(s, px);
    ctx.letterSpacing = `${s.letterSpacing * k}px`;
    ctx.textBaseline = 'alphabetic';
    ctx.textAlign = 'left';
    ctx.lineJoin = 'round';
    const m = ctx.measureText('Ệgy');
    const asc = m.fontBoundingBoxAscent, desc = m.fontBoundingBoxDescent;
    const left = (w: number) => (s.align === 'left' ? cx - blockW / 2 : s.align === 'right' ? cx + blockW / 2 - w : cx - w / 2);
    const padX = s.bgPadX * k;
    const spread = s.outlineWidth * k + s.shadowSize * k * 3 + 2;
    const top = y;
    const rows = lines.map((l, i) => ({ l, x: left(widths[i]), w: widths[i], top: top + padY + i * lh }));

    if (s.bgMode !== 'none') { x0 = Math.min(x0, left(b.w) - padX); x1 = Math.max(x1, left(b.w) + b.w + padX); }
    for (const r of rows) {
      x0 = Math.min(x0, r.x - spread - px * 0.2, s.bgMode === 'line' ? r.x - padX : Infinity);
      x1 = Math.max(x1, r.x + r.w + spread + px * 0.2, s.bgMode === 'line' ? r.x + r.w + padX : -Infinity);
    }
    y0 = Math.min(y0, top - spread - Math.max(0, asc + desc - lh));
    y1 = Math.max(y1, top + b.h + spread + Math.max(0, asc + desc - lh));

    if (!dry) {
      if (s.bgMode !== 'none' && s.bgOpacity > 0) {
        ctx.fillStyle = rgba(s.bgColor, s.bgOpacity);
        ctx.beginPath();
        if (s.bgMode === 'box') ctx.roundRect(left(b.w) - padX, top, b.w + padX * 2, b.h, s.bgRadius * k);
        else rows.forEach((r, i) => {
          // Các dòng nền nối liền nhau, không chồng lên nhau để độ mờ đều
          const t0 = i === 0 ? r.top - padY : r.top, t1 = i === rows.length - 1 ? r.top + lh + padY : r.top + lh;
          ctx.roundRect(r.x - padX, t0, r.w + padX * 2, t1 - t0, s.bgRadius * k);
        });
        ctx.fill();
      }
      const base = (r: { top: number }) => r.top + (lh - (asc + desc)) / 2 + asc;
      if (s.shadowSize > 0) {
        ctx.save();
        ctx.shadowColor = rgba(s.shadowColor, 0.75);
        ctx.shadowBlur = s.shadowSize * k * 1.5;
        ctx.shadowOffsetX = ctx.shadowOffsetY = s.shadowSize * k * 0.6;
        ctx.fillStyle = ctx.strokeStyle = s.outlineWidth > 0 ? s.outlineColor : s.color;
        ctx.lineWidth = s.outlineWidth * k * 2;
        for (const r of rows) s.outlineWidth > 0 ? ctx.strokeText(r.l, r.x, base(r)) : ctx.fillText(r.l, r.x, base(r));
        ctx.restore();
      }
      if (s.outlineWidth > 0) {
        ctx.strokeStyle = s.outlineColor;
        ctx.lineWidth = s.outlineWidth * k * 2;
        for (const r of rows) ctx.strokeText(r.l, r.x, base(r));
      }
      ctx.fillStyle = s.color;
      for (const r of rows) ctx.fillText(r.l, r.x, base(r));
    }
    y += b.h + gap;
  }
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

export interface Segment { start: number; end: number; blocks: Block[]; key: string }

/** Chia phim thành các đoạn mà hình phụ đề không đổi. */
export function segments(src: Cue[], dst: Cue[], style: StyleSet, duration: number): Segment[] {
  const used = [...(style.show === 'dst' ? [] : src), ...(style.show === 'src' ? [] : dst)];
  const pts = [...new Set([0, duration, ...used.flatMap((c) => [c.start, c.end])])]
    .filter((t) => t >= 0 && t <= duration).sort((a, b) => a - b);
  const out: Segment[] = [];
  for (let i = 0; i + 1 < pts.length; i++) {
    const blocks = blocksAt(src, dst, style, pts[i]);
    const key = JSON.stringify(blocks.map((b) => [b.text, b.style === style.dst]));
    const last = out[out.length - 1];
    if (last && last.key === key) last.end = pts[i + 1];
    else out.push({ start: pts[i], end: pts[i + 1], blocks, key });
  }
  return out;
}
