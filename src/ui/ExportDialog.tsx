import { tx } from '../core/i18n';
import { useEffect, useRef, useState } from 'react';
import { get, set, task, toast, useApp } from './store';
import { drawBlocks, fontOf, segments } from '../core/draw';
import { toBilingualSrt, toSrt } from '../core/srt';
import { baseName, call } from './native';
import { Check, Group, Icon, Seg } from './bits';
import { useSlots } from './Player';
import { DinoProgress } from './Dino';
import { LANGS, saveSrt } from './Panels';
import { dubUnits } from '../core/dub';
import type { Encoder, ExportJob } from '../../electron/export';

const ENC: Record<Encoder, string> = { cpu: tx('CPU (đẹp nhất)'), nvenc: tx('Card NVIDIA (nhanh)'), qsv: tx('Intel Quick Sync (nhanh)'), amf: tx('Card AMD (nhanh)') };
type Mode = 'burn' | 'soft' | 'none';

/** Vẽ từng hình phụ đề bằng đúng hàm của khung xem trước, cắt sát vùng chữ rồi gửi cho ffmpeg ghép. */
async function renderFrames(id: string, stop: () => boolean) {
  const { src, dst, style, fit, video } = get();
  const W = video!.width, H = video!.height;
  const chars = [...new Set([...src, ...dst].map((c) => c.text + c.text.toLocaleUpperCase('vi')).join(''))].join('');
  await Promise.all([style.dst, style.src].map((s) => document.fonts.load(fontOf(s, 40), chars)));
  const segs = segments(src, dst, style, video!.duration);
  const probe = new OffscreenCanvas(8, 8).getContext('2d')!;
  let x0 = W, y0 = H, x1 = 0, y1 = 0;
  const seen = new Map<string, string>();
  for (const s of segs) {
    if (seen.has(s.key)) continue;
    seen.set(s.key, '');
    const b = drawBlocks(probe, s.blocks, style, W, H, fit, true);
    if (b) { x0 = Math.min(x0, b.x); y0 = Math.min(y0, b.y); x1 = Math.max(x1, b.x + b.w); y1 = Math.max(y1, b.y + b.h); }
  }
  if (x1 <= x0) throw new Error(tx('Không có câu phụ đề nào để in lên video. Kiểm tra mục "Hiện trên video" trong thẻ Kiểu chữ.'));
  // Tọa độ chẵn để màu (lấy mẫu 4:2:0) không bị xê dịch nửa điểm ảnh
  const x = Math.max(0, Math.floor(x0 / 2) * 2), y = Math.max(0, Math.floor(y0 / 2) * 2);
  const w = Math.max(2, Math.ceil((Math.min(W, x1) - x) / 2) * 2), h = Math.max(2, Math.ceil((Math.min(H, y1) - y) / 2) * 2);
  const c = new OffscreenCanvas(w, h), g = c.getContext('2d')!;
  let n = 0;
  for (const s of segs) {
    if (seen.get(s.key)) continue;
    if (stop()) return null;
    g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, w, h); g.translate(-x, -y);
    drawBlocks(g, s.blocks, style, W, H, fit);
    const name = `${n++}.png`;
    await call('exportFrame', id, name, new Uint8Array(await (await c.convertToBlob({ type: 'image/png' })).arrayBuffer()));
    seen.set(s.key, name);
    if (n % 20 === 0) useApp.setState((st) => (st.busy.export ? { busy: { ...st.busy, export: { job: 'export', label: tx('Vẽ phụ đề'), p: n / seen.size } } } : {}));
  }
  return { frames: segs.map((s) => ({ file: seen.get(s.key)!, start: s.start, end: s.end })), overlay: { x, y } };
}

export function ExportDialog() {
  const video = useApp((s) => s.video)!, src = useApp((s) => s.src), dst = useApp((s) => s.dst), dub = useApp((s) => s.dub), style = useApp((s) => s.style), fit = useApp((s) => s.fit), busy = useApp((s) => s.busy.export);
  const slots = useSlots();
  const has = src.length + dst.length > 0;
  const [mode, setMode] = useState<Mode>(has ? 'burn' : 'none');
  const [crf, setCrf] = useState<'16' | '20' | '24'>('16');
  const [codec, setCodec] = useState<'h264' | 'hevc'>(video.bitDepth > 8 || video.vcodec === 'hevc' ? 'hevc' : 'h264');
  const [box, setBox] = useState<'mp4' | 'mkv'>(/\.mkv$/i.test(video.path) ? 'mkv' : 'mp4');
  const [encoders, setEncoders] = useState<Encoder[]>(['cpu']), [encoder, setEncoder] = useState<Encoder>('cpu');
  const [withDub, setWithDub] = useState(dub.enabled && slots.length > 0), [keepOriginal, setKeep] = useState(true);
  const [eta, setEta] = useState('');
  const began = useRef(0), stopped = useRef(false), dlg = useRef<HTMLDialogElement>(null);
  useEffect(() => { dlg.current?.showModal(); call<Encoder[]>('encoders').then(setEncoders, () => {}); }, []);
  useEffect(() => {
    if (!busy || busy.label !== tx('Xuất video') || !busy.p) { began.current = 0; setEta(''); return; }
    if (!began.current) { began.current = Date.now() - 1; return; }
    const el = (Date.now() - began.current) / 1000;
    if (el > 5 && busy.p > 0.01) { const left = (el / busy.p) * (1 - busy.p); setEta(left > 90 ? tx`còn khoảng ${Math.round(left / 60)} phút` : tx`còn khoảng ${Math.ceil(left / 5) * 5} giây`); }
  }, [busy]);
  const missing = withDub ? dubUnits(src, dst, dub).length - slots.length : 0;
  const slotData = () => slots.map((s) => ({ file: s.clip.file, start: s.start, end: s.end, rate: s.rate }));

  const run = async () => {
    const out = await call<string | null>('pickSave', box, video.path.replace(/\.[^.\\/]+$/, '') + (mode === 'none' ? '.thuyet-minh.' : '.phu-de.') + box);
    if (!out) return;
    stopped.current = false;
    const id = await call<string>('exportBegin');
    const r = await task('export', tx('Đang chuẩn bị'), async () => {
      const lang = (code: string) => LANGS.find((l) => l[0] === code)?.[2] ?? 'und';
      let to = 'vi'; try { to = localStorage.getItem('to') ?? 'vi'; } catch { /* mặc định */ }
      const subs = [
        ...(dst.length && style.show !== 'src' ? [{ srt: toSrt(dst, fit), lang: lang(to), title: tx('Bản dịch') }] : []),
        ...(src.length && style.show !== 'dst' ? [{ srt: toSrt(src, fit), lang: 'und', title: tx('Bản gốc') }] : []),
      ];
      if (mode === 'soft' && !subs.length) throw new Error(tx('Không có phụ đề để nhúng.'));
      const art = mode === 'burn' ? await renderFrames(id, () => stopped.current) : null;
      if (mode === 'burn' && !art) return null;
      const j: ExportJob = { video, output: out, mode, codec, crf: +crf + (codec === 'hevc' ? 1 : 0), encoder, ...(art ?? {}), subs,
        dub: withDub ? { slots: slotData(), settings: dub, keepOriginal } : null };
      return call<{ size: number }>('exportRun', id, j);
    });
    call('exportEnd', id);
    if (r) { set({ exporting: false }); toast(tx`Đã xuất ${baseName(out)} (${(r.size / 1048576).toFixed(0)} MB).`, 'info', { label: tx('Mở thư mục'), run: () => call('reveal', out) }); }
  };
  const wav = async () => {
    const out = await call<string | null>('pickSave', 'wav', video.path.replace(/\.[^.\\/]+$/, '') + '.thuyet-minh.wav');
    if (!out) return;
    const id = await call<string>('exportBegin');
    await task('export', tx('Ghép giọng đọc'), async () => { await call('exportDub', id, { slots: slotData(), settings: dub, keepOriginal: false }, video.duration, out); toast(tx('Đã lưu file giọng đọc.'), 'info', { label: tx('Mở thư mục'), run: () => call('reveal', out) }); });
    call('exportEnd', id);
  };
  const close = () => { if (!busy) set({ exporting: false }); };

  return (
    <dialog ref={dlg} className="export" onCancel={(e) => { e.preventDefault(); close(); }}>
      <header><h2>{tx('Xuất video')}</h2><button className="icon" aria-label={tx('Đóng')} disabled={!!busy} onClick={close}><Icon n="x" /></button></header>
      {busy ? (
        <div className="working"><p><b>{busy.label}</b> {busy.p != null && `${Math.floor(busy.p * 100)}%`} <span className="muted">{eta}</span></p><DinoProgress p={busy.p} size={48} />
          <button onClick={() => { stopped.current = true; call('cancel', 'export'); }}>{tx('Hủy xuất')}</button></div>
      ) : (
        <>
          <Group title={tx('Phụ đề')}>
            <Seg<Mode> label={tx('Phụ đề')} value={mode} onChange={setMode} options={[...(has ? [['burn', tx('In lên hình')], ['soft', tx('Bật tắt được')]] as [Mode, string][] : []), ['none', tx('Không kèm')]]} />
            <p className="hint">{mode === 'burn' ? tx('Chữ in thẳng vào hình đúng như khung xem trước, xem được ở mọi nơi. Hình phải nén lại một lần.') : mode === 'soft' ? tx('Hình giữ nguyên từng bit như video gốc, xuất rất nhanh. Người xem bật tắt phụ đề trong trình phát; phông và màu do trình phát quyết định.') : tx('Hình giữ nguyên từng bit như video gốc.')}</p>
          </Group>
          {mode === 'burn' && <Group title={tx('Chất lượng hình')}>
            <Seg label={tx('Chất lượng')} value={crf} onChange={setCrf} options={[['16', tx('Ngang bản gốc')], ['20', tx('Cao')], ['24', tx('File nhẹ')]]} />
            <p className="hint">{tx`Giữ nguyên ${video.width}×${video.height}, ${Math.round(video.fps * 100) / 100} hình/giây${video.bitDepth > 8 && codec === 'hevc' ? tx(', 10 bit màu') : ''}.${crf === '16' ? tx(' Mắt thường không phân biệt được với bản gốc; file có thể nặng hơn bản gốc.') : ''}`}</p>
            <div className="two">
              <label className="field">{tx('Chuẩn nén')}<select value={codec} onChange={(e) => setCodec(e.target.value as 'h264')}><option value="h264">{tx('H.264, máy nào cũng xem được')}</option><option value="hevc">{tx('H.265, file nhỏ hơn')}</option></select></label>
              <label className="field">{tx('Nén bằng')}<select value={encoder} onChange={(e) => setEncoder(e.target.value as Encoder)}>{encoders.map((e) => <option key={e} value={e}>{ENC[e]}</option>)}</select></label>
            </div>
            {video.bitDepth > 8 && codec === 'h264' && <p className="warn">{tx('Video gốc 10 bit màu. Chọn H.265 để không bị giảm dải màu.')}</p>}
          </Group>}
          <Group title={tx('Âm thanh')}>
            <Check label={tx('Kèm thuyết minh')} value={withDub} onChange={(v) => (slots.length ? setWithDub(v) : toast(tx('Chưa có giọng đọc. Tạo trong thẻ Thuyết minh trước.'), 'error'))} />
            {withDub && video.acodec && <Check label={tx('Kèm thêm một đường tiếng gốc để người xem chuyển qua lại')} value={keepOriginal} onChange={setKeep} />}
            {!withDub && <p className="hint">{tx('Tiếng gốc được chép nguyên, không nén lại khi định dạng cho phép.')}</p>}
            {missing > 0 && <p className="warn">{tx`Còn ${missing} câu chưa có giọng đọc và sẽ bị im lặng.`}</p>}
          </Group>
          <Group title={tx('Loại file')}><Seg label={tx('Loại file')} value={box} onChange={setBox} options={[['mp4', 'MP4'], ['mkv', 'MKV']]} /></Group>
          <footer>
            <span className="muted">{tx('Chỉ lấy file:')}</span>
            <button className="link" disabled={!has} onClick={() => saveSrt(style.show === 'both' ? toBilingualSrt(src, dst, style.srcPosition === 'above', fit) : toSrt(style.show === 'src' ? src : dst, fit), style.show === 'both' ? 'song-ngu' : style.show === 'src' ? 'goc' : 'dich')}>{tx('Phụ đề SRT')}</button>
            <button className="link" disabled={!slots.length} onClick={wav}>{tx('Giọng đọc WAV')}</button>
            <span className="grow" />
            <button className="primary" disabled={mode === 'none' && !withDub} onClick={run}>{tx('Xuất video')}</button>
          </footer>
        </>
      )}
    </dialog>
  );
}
