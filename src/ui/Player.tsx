import { tx } from '../core/i18n';
import { useEffect, useMemo, useRef, useState } from 'react';
import { clock, endGesture, get, makeProxy, openVideo, set, setStyle, useApp } from './store';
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

const short = (ms: number) => { const s = Math.max(0, Math.floor(ms / 1000)), h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60; return `${h ? `${h}:${String(m).padStart(2, '0')}` : m}:${String(s % 60).padStart(2, '0')}`; };
/** Thanh tua cả phim: bấm hoặc kéo để tới chỗ bất kỳ, rê chuột để xem giờ và câu thoại ở đó. */
function SeekBar({ duration }: { duration: number }) {
  const bar = useRef<HTMLDivElement>(null), fill = useRef<HTMLElement>(null), held = useRef(false);
  const [tip, setTip] = useState<{ x: number; t: number; text: string } | null>(null);
  useEffect(() => {
    const f = () => { const p = duration ? Math.min(1, clock.t / duration) : 0; fill.current?.style.setProperty('--p', String(p)); bar.current?.setAttribute('aria-valuenow', String(Math.round(clock.t / 1000))); bar.current?.setAttribute('aria-valuetext', short(clock.t)); };
    f(); clock.listeners.add(f);
    return () => { clock.listeners.delete(f); };
  }, [duration]);
  const at = (e: React.PointerEvent) => { const r = bar.current!.getBoundingClientRect(), x = Math.max(0, Math.min(r.width, e.clientX - r.left)); return { x, w: r.width, t: (x / r.width) * duration }; };
  const show = (e: React.PointerEvent) => {
    const { x, w, t } = at(e), s = get(), hit = (l: { start: number; end: number; text: string }[]) => l.find((c) => c.start <= t && c.end > t)?.text.replace(/\n/g, ' ');
    setTip({ x: Math.max(70, Math.min(w - 70, x)), t, text: (hit(s.dst) ?? hit(s.src) ?? '').slice(0, 60) });
    if (held.current) clock.seek(t);
  };
  return (
    <div className="seek" ref={bar} role="slider" tabIndex={duration ? 0 : -1} aria-label={tx('Tua video')} aria-valuemin={0} aria-valuemax={Math.round(duration / 1000)} aria-disabled={!duration}
      onPointerDown={(e) => { if (!duration || e.button) return; held.current = true; e.currentTarget.setPointerCapture(e.pointerId); show(e); }}
      onPointerMove={(e) => duration && show(e)} onPointerUp={() => { held.current = false; }} onPointerCancel={() => { held.current = false; }} onPointerLeave={() => { if (!held.current) setTip(null); }}>
      <i ref={fill} />
      {tip && <span className="seek-tip" style={{ left: tip.x }}><b>{short(tip.t)}</b>{tip.text && ` ${tip.text}`}</span>}
    </div>
  );
}

export function Player() {
  const video = useApp((s) => s.video), playSrc = useApp((s) => s.playSrc);
  const src = useApp((s) => s.src), dst = useApp((s) => s.dst), style = useApp((s) => s.style), fit = useApp((s) => s.fit), dub = useApp((s) => s.dub);
  const slots = useSlots();
  const vid = useRef<HTMLVideoElement>(null), canvas = useRef<HTMLCanvasElement>(null), stage = useRef<HTMLDivElement>(null);
  const label = useRef<HTMLSpanElement>(null);
  const box = useRef<Box | null>(null);
  const stopAt = useRef<number | null>(null);
  const root = useRef<HTMLElement>(null), wide = useApp((s) => s.wide);
  const [full, setFull] = useState(false), [idle, setIdle] = useState(false);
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

  useEffect(() => {
    clock.fullscreen = () => { if (document.fullscreenElement) document.exitFullscreen(); else if (get().video) root.current?.requestFullscreen().catch(() => {}); };
    const f = () => setFull(document.fullscreenElement === root.current);
    document.addEventListener('fullscreenchange', f);
    return () => document.removeEventListener('fullscreenchange', f);
  }, []);
  // Toàn màn hình: để yên chuột 2,5 giây khi đang phát thì ẩn thanh điều khiển
  useEffect(() => {
    setIdle(false);
    if (!full || !playing) return;
    let id = 0;
    const wake = () => { setIdle(false); clearTimeout(id); id = window.setTimeout(() => setIdle(true), 2500); };
    wake(); addEventListener('pointermove', wake); addEventListener('pointerdown', wake);
    return () => { clearTimeout(id); removeEventListener('pointermove', wake); removeEventListener('pointerdown', wake); };
  }, [full, playing]);
  const setVolume = (v: number) => { setVol(v); if (vid.current) vid.current.volume = v; };
  const loud = useRef(1);

  const drag = (e: React.PointerEvent) => {
    if (e.button) return;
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
    <section className={`player${full ? ' full' : ''}${idle ? ' idle' : ''}`} ref={root}>
      <div className="stage" ref={stage}>
        {!video && (
          <div className="empty">
            <Dino size={112} />
            <p>{tx('Thả video và file phụ đề vào đây cho Dino, hoặc')}</p>
            <button className="primary" onClick={() => openVideo()}>{tx('Mở video')}</button>
          </div>
        )}
        <div className="frame" style={{ width: size.w, height: size.h, display: video ? 'block' : 'none' }}>
          <video ref={vid} src={playSrc ? mediaUrl(playSrc) : undefined} preload="auto"
            onPlay={() => { setPlaying(true); clock.playing = true; }} onPause={() => { setPlaying(false); clock.playing = false; }}
            onSeeked={(e) => { if (e.currentTarget.paused) paint.current(); }}
            onLoadedMetadata={(e) => { e.currentTarget.currentTime = clock.t / 1000; if (!e.currentTarget.videoWidth) makeProxy(); }}
            onError={() => { if (get().playSrc) makeProxy(); }} />
          <canvas ref={canvas} style={{ width: size.w, height: size.h }} onPointerDown={drag} onDoubleClick={() => clock.fullscreen()}
            onPointerMove={(e) => {
              const b = box.current, r = e.currentTarget.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top;
              e.currentTarget.style.cursor = b && x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h ? 'move' : 'default';
            }} />
          {guide && <i className="guide" />}
        </div>
      </div>
      <div className="controls">
        <SeekBar duration={video?.duration ?? 0} />
        <div className="transport">
          <span className="when"><span className="time" ref={label} /><span className="muted time">{video ? formatTime(video.duration, '.') : ''}</span></span>
          <span className="keys">
            <button className="icon" title={tx('Lùi 5 giây (Shift + mũi tên trái)')} aria-label={tx('Lùi 5 giây')} disabled={!video} onClick={() => clock.seek(clock.t - 5000)}><Icon n="back5" /></button>
            <button className="icon" title={tx('Lùi 1 khung hình (phím ,)')} aria-label={tx('Lùi 1 khung hình')} disabled={!video} onClick={() => clock.seek(clock.t - 1000 / (video?.fps || 25))}><Icon n="prev" /></button>
            <button className="icon play" title={tx('Phát / dừng (Space)')} aria-label={playing ? tx('Dừng') : tx('Phát')} disabled={!video} onClick={() => clock.toggle()}><Icon n={playing ? 'pause' : 'play'} /></button>
            <button className="icon" title={tx('Tới 1 khung hình (phím .)')} aria-label={tx('Tới 1 khung hình')} disabled={!video} onClick={() => clock.seek(clock.t + 1000 / (video?.fps || 25))}><Icon n="next" /></button>
            <button className="icon" title={tx('Tới 5 giây (Shift + mũi tên phải)')} aria-label={tx('Tới 5 giây')} disabled={!video} onClick={() => clock.seek(clock.t + 5000)}><Icon n="fwd5" /></button>
          </span>
          <span className="extras">
            <select aria-label={tx('Tốc độ phát')} title={tx('Tốc độ phát')} value={speed} onChange={(e) => setSpeed(+e.target.value)}>{[0.5, 0.75, 1, 1.25, 1.5, 2].map((x) => <option key={x} value={x}>{x}x</option>)}</select>
            <button className="icon" title={vol ? tx('Tắt tiếng') : tx('Bật tiếng')} aria-label={vol ? tx('Tắt tiếng') : tx('Bật tiếng')} onClick={() => { if (vol) { loud.current = vol; setVolume(0); } else setVolume(loud.current); }}><Icon n={vol ? 'sound' : 'mute'} /></button>
            <input type="range" aria-label={tx('Âm lượng')} title={tx('Âm lượng')} min={0} max={1} step={0.05} value={vol} onChange={(e) => setVolume(+e.target.value)} />
            {!full && <button className="icon" aria-pressed={wide} title={wide ? tx('Hiện lại danh sách và bảng chỉnh (T)') : tx('Phóng to khung video, tạm ẩn hai bên (T)')} aria-label={wide ? tx('Thu khung video') : tx('Phóng to khung video')} disabled={!video} onClick={() => set({ wide: !wide })}><Icon n="wide" /></button>}
            <button className="icon" title={full ? tx('Thoát toàn màn hình (Esc)') : tx('Toàn màn hình (F, hoặc bấm đúp vào video)')} aria-label={full ? tx('Thoát toàn màn hình') : tx('Toàn màn hình')} disabled={!video} onClick={() => clock.fullscreen()}><Icon n={full ? 'small' : 'full'} /></button>
          </span>
        </div>
      </div>
    </section>
  );
}
