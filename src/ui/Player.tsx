import { useEffect, useMemo, useRef, useState } from 'react';
import { clock, endGesture, get, makeProxy, openVideo, setStyle, useApp } from './store';
import { blocksAt, Box, drawBlocks, fontOf } from '../core/draw';
import { duckGain, dubUnits, scheduleDub } from '../core/dub';
import { formatTime } from '../core/srt';
import { mediaUrl } from './native';
import { Icon } from './bits';
import { Dino } from './Dino';

export const useSlots = () => {
  const src = useApp((s) => s.src), dst = useApp((s) => s.dst), dub = useApp((s) => s.dub), clips = useApp((s) => s.clips);
  return useMemo(() => scheduleDub(dubUnits(src, dst, dub), clips, dub), [src, dst, dub, clips]);
};

export function Player() {
  const video = useApp((s) => s.video), playSrc = useApp((s) => s.playSrc);
  const src = useApp((s) => s.src), dst = useApp((s) => s.dst), style = useApp((s) => s.style), fit = useApp((s) => s.fit), dub = useApp((s) => s.dub);
  const slots = useSlots();
  const vid = useRef<HTMLVideoElement>(null), canvas = useRef<HTMLCanvasElement>(null), stage = useRef<HTMLDivElement>(null);
  const label = useRef<HTMLSpanElement>(null);
  const box = useRef<Box | null>(null);
  const stopAt = useRef<number | null>(null);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(1);
  const [vol, setVol] = useState(1);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [guide, setGuide] = useState(false);
  const [fontTick, setFontTick] = useState(0);
  const live = useRef({ slots, dub, vol, speed });
  live.current = { slots, dub, vol, speed };

  useEffect(() => {
    const ro = new ResizeObserver(([e]) => {
      if (!video) return;
      const { width, height } = e.contentRect, k = Math.min(width / video.width, height / video.height);
      setSize({ w: Math.floor(video.width * k), h: Math.floor(video.height * k) });
    });
    ro.observe(stage.current!);
    return () => ro.disconnect();
  }, [video]);

  const paint = useRef(() => {});
  paint.current = () => {
    const c = canvas.current;
    if (!c || !size.w) return;
    const dpr = window.devicePixelRatio || 1, W = Math.round(size.w * dpr), H = Math.round(size.h * dpr);
    if (c.width !== W || c.height !== H) { c.width = W; c.height = H; }
    const ctx = c.getContext('2d')!;
    ctx.clearRect(0, 0, W, H);
    const b = drawBlocks(ctx, blocksAt(src, dst, style, clock.t), style, W, H, fit);
    box.current = b && { x: b.x / dpr, y: b.y / dpr, w: b.w / dpr, h: b.h / dpr };
  };
  useEffect(() => { paint.current(); }, [src, dst, style, fit, size, fontTick]);
  useEffect(() => { const f = () => paint.current(); clock.listeners.add(f); return () => { clock.listeners.delete(f); }; }, []);
  useEffect(() => {
    // Phông đóng gói sẵn chia nhỏ theo bảng chữ, phải nạp đủ phần tiếng Việt trước khi vẽ lên canvas
    const sample = 'aĐđơưạảấầẩẫậắằẳẵặẹẻẽếềểễệỉịọỏốồổỗộớờởỡợụủứừửữựỳỵỷỹ';
    Promise.all([style.dst, style.src].map((s) => document.fonts.load(fontOf(s, 40), sample))).then(() => setFontTick((n) => n + 1), () => {});
  }, [style.dst.fontFamily, style.src.fontFamily, style.dst.bold, style.src.bold, style.dst.italic, style.src.italic]);

  useEffect(() => {
    const v = vid.current!;
    clock.seek = (ms) => {
      const t = Math.max(0, Math.min(ms, video?.duration ?? ms));
      stopAt.current = null;
      if (video) v.currentTime = t / 1000;
      clock.set(t);
    };
    clock.toggle = () => { if (!video) return; stopAt.current = null; v.paused ? v.play().catch(() => {}) : v.pause(); };
    clock.playRange = (a, b) => { clock.seek(a); stopAt.current = b; v.play().catch(() => {}); };
  }, [video]);

  // Vòng lặp phát: đồng hồ, giọng đọc, và hạ âm lượng tiếng gốc
  useEffect(() => {
    let raf = 0;
    let cur: { file: string; el: HTMLAudioElement } | null = null;
    let next: { file: string; el: HTMLAudioElement } | null = null;
    const make = (file: string) => { const el = new Audio(mediaUrl(file)); el.preload = 'auto'; return { file, el }; };
    const silence = () => { cur?.el.pause(); cur = null; };
    const loop = () => {
      raf = requestAnimationFrame(loop);
      const v = vid.current;
      if (!v) return;
      const { slots, dub, vol, speed } = live.current;
      if (!v.paused) {
        const t = v.currentTime * 1000;
        if (stopAt.current != null && t >= stopAt.current) { v.pause(); stopAt.current = null; }
        clock.set(t);
        const on = dub.enabled && slots.length > 0;
        v.volume = Math.min(1, vol * (on ? duckGain(slots, t, dub) : 1));
        if (on) {
          const i = slots.findIndex((s) => s.end > t), s = slots[i];
          if (s && s.start <= t) {
            if (cur?.file !== s.clip.file) {
              silence();
              cur = next?.file === s.clip.file ? next : make(s.clip.file);
              next = null;
              cur.el.currentTime = ((t - s.start) * s.rate) / 1000;
              cur.el.play().catch(() => {});
            }
            cur!.el.playbackRate = s.rate * speed;
            cur!.el.volume = Math.min(1, dub.volume * vol);
            const drift = cur!.el.currentTime * 1000 - (t - s.start) * s.rate;
            if (Math.abs(drift) > 250) cur!.el.currentTime = ((t - s.start) * s.rate) / 1000;
            if (cur!.el.paused && !cur!.el.ended) cur!.el.play().catch(() => {});
          } else silence();
          const up = slots[s && s.start <= t ? i + 1 : i];
          if (up && up.start - t < 3000 && next?.file !== up.clip.file) next = make(up.clip.file);
        } else silence();
      } else if (cur) silence();
    };
    raf = requestAnimationFrame(loop);
    return () => { cancelAnimationFrame(raf); silence(); };
  }, []);
  useEffect(() => { if (vid.current) vid.current.playbackRate = speed; }, [speed, playSrc]);
  useEffect(() => {
    const f = () => { if (label.current) label.current.textContent = formatTime(clock.t, '.'); };
    f(); clock.listeners.add(f);
    return () => { clock.listeners.delete(f); };
  }, []);

  const drag = (e: React.PointerEvent) => {
    const b = box.current, r = canvas.current!.getBoundingClientRect();
    const px = e.clientX - r.left, py = e.clientY - r.top;
    if (!b || px < b.x || px > b.x + b.w || py < b.y || py > b.y + b.h) return clock.toggle();
    const x0 = style.x, y0 = style.y, sx = e.clientX, sy = e.clientY;
    const el = e.currentTarget as HTMLElement;
    el.setPointerCapture(e.pointerId);
    const mv = (m: PointerEvent) => {
      let x = x0 + (m.clientX - sx) / r.width;
      const y = Math.max(0.08, Math.min(1, y0 + (m.clientY - sy) / r.height));
      if (Math.abs(x - 0.5) < 0.012) x = 0.5;
      setGuide(x === 0.5);
      setStyle({ x: Math.max(0, Math.min(1, x)), y }, 'drag-pos');
    };
    const up = () => { el.removeEventListener('pointermove', mv); el.removeEventListener('pointerup', up); setGuide(false); endGesture(); };
    el.addEventListener('pointermove', mv); el.addEventListener('pointerup', up);
  };

  return (
    <section className="player">
      <div className="stage" ref={stage}>
        {!video && (
          <div className="empty">
            <Dino size={112} />
            <p>Thả video và file phụ đề vào đây cho Dino, hoặc</p>
            <button className="primary" onClick={() => openVideo()}>Mở video</button>
          </div>
        )}
        <div className="frame" style={{ width: size.w, height: size.h, display: video ? 'block' : 'none' }}>
          <video ref={vid} src={playSrc ? mediaUrl(playSrc) : undefined} preload="auto"
            onPlay={() => { setPlaying(true); clock.playing = true; }} onPause={() => { setPlaying(false); clock.playing = false; }}
            onSeeked={(e) => { if (e.currentTarget.paused) paint.current(); }}
            onLoadedMetadata={(e) => { e.currentTarget.currentTime = clock.t / 1000; if (!e.currentTarget.videoWidth) makeProxy(); }}
            onError={() => { if (get().playSrc) makeProxy(); }} />
          <canvas ref={canvas} style={{ width: size.w, height: size.h }} onPointerDown={drag}
            onPointerMove={(e) => {
              const b = box.current, r = e.currentTarget.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top;
              e.currentTarget.style.cursor = b && x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h ? 'move' : 'default';
            }} />
          {guide && <i className="guide" />}
        </div>
      </div>
      <div className="transport">
        <button className="icon" title="Lùi 1 khung hình (,)" disabled={!video} onClick={() => clock.seek(clock.t - 1000 / (video?.fps || 25))}><Icon n="prev" /></button>
        <button className="icon play" title="Phát / dừng (Space)" aria-label={playing ? 'Dừng' : 'Phát'} disabled={!video} onClick={() => clock.toggle()}><Icon n={playing ? 'pause' : 'play'} /></button>
        <button className="icon" title="Tới 1 khung hình (.)" disabled={!video} onClick={() => clock.seek(clock.t + 1000 / (video?.fps || 25))}><Icon n="next" /></button>
        <span className="time" ref={label} /><span className="muted time">{video ? formatTime(video.duration, '.') : ''}</span>
        <span className="grow" />
        <label className="inline">Tốc độ
          <select value={speed} onChange={(e) => setSpeed(+e.target.value)}>{[0.5, 0.75, 1, 1.25, 1.5, 2].map((x) => <option key={x} value={x}>{x}x</option>)}</select>
        </label>
        <label className="inline">Âm lượng <input type="range" min={0} max={1} step={0.05} value={vol} onChange={(e) => { setVol(+e.target.value); if (vid.current) vid.current.volume = +e.target.value; }} /></label>
      </div>
    </section>
  );
}
