import { getLang, tx } from '../core/i18n';
import { LangButton, UpdateButton } from './Update';
import { useEffect, useRef, useState } from 'react';
import { clock, edit, endGesture, get, patchCue, set, useApp } from './store';
import { Cue, DstCue, Track } from '../core/types';
import { groupKey } from '../core/fit';
import { findOverlaps } from '../core/timing';
import { useSlots } from './Player';
import { HEAD } from './dinoHead';

const RULER = 24, WAVE = 46, ROW = 38, DUB = 24, GAP = 4, LABEL = 84;
const Y = { wave: RULER, src: RULER + WAVE + GAP, dst: RULER + WAVE + ROW + GAP * 2, dub: RULER + WAVE + ROW * 2 + GAP * 3 };
export const TIMELINE_H = Y.dub + DUB + 8;
const C = { bg: '#1f2833', ruler: '#2e3a49', tick: '#5b6c82', text: '#a9b6c5', wave: '#5d7694', src: '#8fd0e6', dst: '#ffd95e', dub: '#c2a5f2', bad: '#ff8f7d', head: '#ffffff', ink: '#17202a' };

type Drag = { kind: 'seek' } | { kind: 'move' | 'start' | 'end'; track: Track; id: string; grab: number; start: number; end: number; mate?: string };

const shortcuts = () => set({ ask: { title: tx('Phím tắt và cách kéo'), options: [], body: tx('Xem video\nSpace: phát, dừng\nMũi tên trái, phải: tua 1 giây; giữ Shift: 5 giây\n, và . : lùi, tới một khung hình\nF: toàn màn hình. T: phóng to khung video\n\nSửa câu\nMũi tên lên, xuống: câu trước, câu sau\n[ và ]: đặt giờ bắt đầu, kết thúc tại vị trí phát\nS: ngắt câu dịch đang chọn. Delete: xóa câu\nCtrl + Z, Ctrl + Y: hoàn tác, làm lại\n\nTrên timeline\nKéo câu để dời, kéo mép để đổi giờ. Bấm đúp để nghe câu đó\nLăn chuột để cuộn, Ctrl + lăn để phóng\nGiữ Alt khi kéo để không hít vào mốc') } });

export function Timeline() {
  const ref = useRef<HTMLCanvasElement>(null);
  const view = useRef({ px: 90, left: 0 }); // px mỗi giây, mép trái tính bằng ms
  const drag = useRef<Drag | null>(null);
  const [zoom, setZoom] = useState(90);
  const src = useApp((s) => s.src), dst = useApp((s) => s.dst), sel = useApp((s) => s.sel), peaks = useApp((s) => s.peaks), video = useApp((s) => s.video), dubOn = useApp((s) => s.dub.enabled);
  const slots = useSlots();
  const duration = Math.max(video?.duration ?? 0, src[src.length - 1]?.end ?? 0, dst[dst.length - 1]?.end ?? 0, 10000);

  const st = useRef({ src, dst, sel, peaks, slots, duration, dubOn, bad: new Set<string>() });
  useEffect(() => { st.current = { src, dst, sel, peaks, slots, duration, dubOn, bad: new Set([...findOverlaps(src), ...findOverlaps(dst)]) }; dirty.current = true; });
  const dirty = useRef(true);

  const xOf = (ms: number) => LABEL + ((ms - view.current.left) / 1000) * view.current.px;
  const tOf = (x: number) => view.current.left + ((x - LABEL) / view.current.px) * 1000;
  const clampLeft = (w: number) => { const span = ((w - LABEL) / view.current.px) * 1000; view.current.left = Math.max(0, Math.min(view.current.left, st.current.duration - span * 0.6)); };

  useEffect(() => {
    let raf = 0;
    const mark = () => { dirty.current = true; };
    clock.listeners.add(mark);
    const ro = new ResizeObserver(mark);
    ro.observe(ref.current!);
    const draw = () => {
      raf = requestAnimationFrame(draw);
      if (!dirty.current) return;
      dirty.current = false;
      const c = ref.current!, dpr = window.devicePixelRatio || 1, W = c.clientWidth, H = c.clientHeight;
      if (c.width !== W * dpr || c.height !== H * dpr) { c.width = W * dpr; c.height = H * dpr; }
      const g = c.getContext('2d')!;
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      const s = st.current, v = view.current;
      if (clock.playing && !drag.current) { const x = xOf(clock.t); if (x > W - 60 || x < LABEL) v.left = clock.t - 500; }
      clampLeft(W);
      g.fillStyle = C.bg; g.fillRect(0, 0, W, H);
      g.fillStyle = C.ruler; g.fillRect(0, 0, W, RULER);
      g.font = '11px "Be Vietnam Pro"'; g.textBaseline = 'middle'; g.textAlign = 'left';

      const step = [100, 200, 500, 1000, 2000, 5000, 10000, 30000, 60000, 300000, 600000].find((x) => (x / 1000) * v.px > 74) ?? 1800000;
      const right = tOf(W);
      for (let t = Math.floor(v.left / step) * step; t < right; t += step) {
        const x = xOf(t);
        if (x < LABEL) continue;
        g.fillStyle = C.tick; g.fillRect(x, RULER - 6, 1, 6);
        const sec = t / 1000, h = Math.floor(sec / 3600), m = Math.floor(sec / 60) % 60;
        g.fillStyle = C.text;
        g.fillText(`${h ? h + ':' + String(m).padStart(2, '0') : m}:${step < 1000 ? (sec % 60).toFixed(1).padStart(4, '0') : String(Math.floor(sec % 60)).padStart(2, '0')}`, x + 4, RULER / 2);
      }
      if (s.peaks) {
        g.fillStyle = C.wave;
        const mid = Y.wave + WAVE / 2, per = 1000 / v.px / 10; // số đỉnh mỗi pixel
        for (let x = LABEL; x < W; x++) {
          const a = Math.floor(tOf(x) / 10), b = Math.max(a + 1, Math.ceil(a + per));
          let p = 0;
          for (let i = a; i < b && i < s.peaks.length; i++) if (s.peaks[i] > p) p = s.peaks[i];
          const h = Math.max(1, Math.sqrt(p / 255) * (WAVE - 6));
          g.fillRect(x, mid - h / 2, 1, h);
        }
      }
      // Khung câu gốc của câu đang chọn, làm mốc canh cho câu dịch
      const selDst = s.sel?.track === 'dst' ? s.dst.find((d) => d.id === s.sel!.id) : null;
      for (const id of selDst?.srcIds ?? (s.sel?.track === 'src' ? [s.sel.id] : [])) {
        const c0 = s.src.find((c) => c.id === id);
        if (c0) { g.fillStyle = 'rgba(143,208,230,.13)'; g.fillRect(xOf(c0.start), RULER, xOf(c0.end) - xOf(c0.start), H - RULER); }
      }
      const row = (list: Cue[], track: Track, y: number, color: string) => {
        g.fillStyle = 'rgba(255,255,255,.035)'; g.fillRect(LABEL, y, W, ROW);
        for (const c of list) {
          if (c.end < v.left) continue;
          if (c.start > right) break;
          const x = Math.max(LABEL - 4, xOf(c.start)), w = Math.max(2, xOf(c.end) - x - 1), on = s.sel?.id === c.id;
          g.globalAlpha = on ? 1 : 0.8;
          g.fillStyle = color;
          g.beginPath(); g.roundRect(x, y + 2, w, ROW - 4, 3); g.fill();
          g.globalAlpha = 1;
          if (s.bad.has(c.id)) { g.fillStyle = C.bad; g.fillRect(x + w - 4, y + 2, 4, ROW - 4); }
          if (on) { g.strokeStyle = '#fff'; g.lineWidth = 2; g.stroke(); }
          if (w > 22) {
            g.save(); g.beginPath(); g.rect(x, y, w - 4, ROW); g.clip();
            g.fillStyle = C.ink; g.font = '600 12px "Be Vietnam Pro"';
            g.fillText(((c as DstCue).locked ? '🔒 ' : '') + c.text.replace(/\n/g, ' '), x + 6, y + ROW / 2 + 1);
            g.restore();
          }
        }
      };
      row(s.src, 'src', Y.src, C.src);
      row(s.dst, 'dst', Y.dst, C.dst);
      for (const k of s.slots) {
        if (k.end < v.left || k.start > right) continue;
        g.globalAlpha = s.dubOn ? 0.95 : 0.4;
        g.fillStyle = k.late > 400 ? C.bad : C.dub;
        const x = xOf(k.start), w = Math.max(2, xOf(k.end) - x);
        g.beginPath(); g.roundRect(x, Y.dub + 2, w, DUB - 4, 3); g.fill();
        g.globalAlpha = 1;
        if (w > 40 && k.rate > 1.02) { g.fillStyle = C.ink; g.font = '600 11px "Be Vietnam Pro"'; g.fillText(`${k.rate.toFixed(2)}x`, x + 5, Y.dub + DUB / 2 + 1); }
      }
      g.fillStyle = '#26303d'; g.fillRect(0, RULER, LABEL, H);
      g.font = '600 12px "Be Vietnam Pro"';
      ([[tx('Âm thanh'), Y.wave + WAVE / 2, C.text], [(getLang() === 'en' ? 'Original' : 'Câu gốc'), Y.src + ROW / 2, C.src], [(getLang() === 'en' ? 'Translated' : 'Câu dịch'), Y.dst + ROW / 2, C.dst], [tx('Giọng đọc'), Y.dub + DUB / 2, C.dub]] as const)
        .forEach(([t, y, col]) => { g.fillStyle = col; g.fillText(t, 12, y); });
      // Ranh giới các phần khi video dùng nhiều file phụ đề
      const seen = new Set<number>();
      for (const c of s.src) {
        const p = c.part ?? 0;
        if (!p || seen.has(p)) continue;
        seen.add(p);
        const bx = xOf(c.start);
        if (bx < LABEL || bx > W) continue;
        g.fillStyle = C.src; g.fillRect(bx - 1, RULER, 2, H - RULER);
        g.font = '600 11px "Be Vietnam Pro"'; const t = tx`Phần ${p + 1}`, tw = g.measureText(t).width + 10;
        g.fillRect(bx - 1, RULER, tw, 16); g.fillStyle = C.ink; g.fillText(t, bx + 4, RULER + 8);
      }
      const x = xOf(clock.t);
      if (x >= LABEL) { g.fillStyle = C.head; g.fillRect(x - 0.75, 0, 1.5, H); if (HEAD.complete && HEAD.naturalWidth) {
        // Dino đứng trên vạch phát, nhún chân khi đang chạy
        const hop = clock.playing ? Math.abs(Math.sin(clock.t / 110)) * 3 : 0;
        g.drawImage(HEAD, x - 13, -1 - hop, 26, 26);
      } }
    };
    raf = requestAnimationFrame(draw);
    return () => { cancelAnimationFrame(raf); clock.listeners.delete(mark); ro.disconnect(); };
  }, []);

  // Chọn câu ở nơi khác thì cuộn timeline tới đó
  useEffect(() => {
    const c = sel && (sel.track === 'src' ? src : dst).find((x) => x.id === sel.id);
    if (!c || drag.current) return;
    const W = ref.current!.clientWidth, x = xOf(c.start);
    if (x < LABEL || xOf(c.end) > W) { view.current.left = Math.max(0, c.start - ((W - LABEL) / view.current.px) * 250); dirty.current = true; }
  }, [sel?.id]);

  const setPx = (px: number, anchorX?: number) => {
    const W = ref.current!.clientWidth, x = anchorX ?? Math.max(LABEL, Math.min(W, xOf(clock.t))), t = tOf(x);
    view.current.px = Math.max(2, Math.min(500, px));
    view.current.left = t - ((x - LABEL) / view.current.px) * 1000;
    dirty.current = true; setZoom(view.current.px);
  };
  useEffect(() => {
    const el = ref.current!;
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      if (e.ctrlKey) setPx(view.current.px * Math.exp(-e.deltaY * 0.0018), Math.max(LABEL, e.offsetX));
      else { view.current.left += ((e.deltaX || e.deltaY) / view.current.px) * 1000; dirty.current = true; }
    };
    el.addEventListener('wheel', wheel, { passive: false });
    return () => el.removeEventListener('wheel', wheel);
  }, []);

  const hit = (x: number, y: number): Exclude<Drag, { kind: 'seek' }> | null => {
    const track: Track | null = y >= Y.src && y < Y.src + ROW ? 'src' : y >= Y.dst && y < Y.dst + ROW ? 'dst' : null;
    if (!track || x < LABEL) return null;
    const list = track === 'src' ? src : dst;
    let found: Exclude<Drag, { kind: 'seek' }> | null = null;
    for (const c of list) {
      const a = xOf(c.start), b = xOf(c.end);
      if (x < a - 4 || x > b + 4) continue;
      const edge = Math.min(7, (b - a) / 3);
      const kind = x > b - edge ? 'end' : x < a + edge ? 'start' : 'move';
      const it = { kind, track, id: c.id, grab: tOf(x), start: c.start, end: c.end } as Exclude<Drag, { kind: 'seek' }>;
      if (x >= a && x <= b) return it;
      found ??= it;
    }
    return found;
  };

  const down = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (e.button) return;
    const { offsetX: x, offsetY: y } = e.nativeEvent;
    const h = hit(x, y);
    e.currentTarget.setPointerCapture(e.pointerId);
    if (!h) { drag.current = { kind: 'seek' }; if (x >= LABEL) clock.seek(tOf(x)); return; }
    set({ sel: { track: h.track, id: h.id }, tab: 'cue' });
    // Hai phần của cùng một câu gốc đang chạm nhau: kéo ranh giới chung của cả hai
    if (h.track === 'dst' && h.kind !== 'move') {
      const me = dst.find((d) => d.id === h.id)!;
      h.mate = dst.find((d) => d.id !== me.id && groupKey(d) === groupKey(me) && Math.abs(h.kind === 'end' ? d.start - me.end : d.end - me.start) < 3)?.id;
    }
    drag.current = h;
  };
  const move = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const { offsetX: x, offsetY: y } = e.nativeEvent, d = drag.current;
    if (!d) { const h = hit(x, y); e.currentTarget.style.cursor = h ? (h.kind === 'move' ? 'grab' : 'ew-resize') : 'default'; return; }
    if (d.kind === 'seek') { clock.seek(tOf(Math.max(LABEL, x))); return; }
    let delta = tOf(x) - d.grab;
    if (Math.abs(delta) * view.current.px < 3000 && !e.currentTarget.dataset.moved) return;
    e.currentTarget.dataset.moved = '1';
    if (!e.altKey) {
      const tol = (7 / view.current.px) * 1000;
      const marks = [clock.t];
      for (const c of d.track === 'dst' ? [...src, ...dst] : src) if (c.id !== d.id && c.id !== d.mate && Math.abs(c.start - d.start) < 60000) marks.push(c.start, c.end);
      let best = tol;
      for (const edge of d.kind === 'move' ? [d.start, d.end] : [d[d.kind]])
        for (const m of marks) { const off = m - (edge + delta); if (Math.abs(off) < Math.abs(best)) best = off; }
      if (Math.abs(best) < tol) delta += best;
    }
    const key = 'tl' + d.id;
    if (d.kind === 'move') { const s = Math.max(0, Math.round(d.start + delta)); patchCue(d.track, d.id, { start: s, end: s + d.end - d.start }, key); return; }
    let t = Math.round(d[d.kind] + delta);
    const mate = d.mate && get().dst.find((c) => c.id === d.mate);
    if (d.kind === 'end') { t = Math.max(t, d.start + 100); if (mate) t = Math.min(t, mate.end - 100); } else { t = Math.max(0, Math.min(t, d.end - 100)); if (mate) t = Math.max(t, mate.start + 100); }
    if (mate) edit({ dst: get().dst.map((c) => (c.id === d.id ? { ...c, [d.kind]: t, locked: true } : c.id === mate.id ? { ...c, [d.kind === 'end' ? 'start' : 'end']: t, locked: true } : c)) }, key);
    else patchCue(d.track, d.id, { [d.kind]: t }, key);
  };
  const up = (e: React.PointerEvent<HTMLCanvasElement>) => { delete e.currentTarget.dataset.moved; drag.current = null; endGesture(); };

  return (
    <section className="timeline">
      <canvas ref={ref} style={{ height: TIMELINE_H }} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}
        onDoubleClick={(e) => { const h = hit(e.nativeEvent.offsetX, e.nativeEvent.offsetY); if (h) clock.playRange(h.start, h.end); }} />
      <div className="timeline-foot">
        <button className="link muted" onClick={shortcuts}>{tx('Phím tắt và cách kéo')}</button>
        <LangButton /><UpdateButton /><label className="inline" title={tx('Ctrl + lăn chuột trên timeline')}>{tx('Phóng timeline')}{' '}<input type="range" min={0} max={100} value={(Math.log(zoom / 2) / Math.log(250)) * 100} onChange={(e) => setPx(2 * 250 ** (+e.target.value / 100))} /></label>
      </div>
    </section>
  );
}
