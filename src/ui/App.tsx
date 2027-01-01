import { getLang, tx } from '../core/i18n';
import { BatchDialog } from './BatchDialog';
import { FlowBar, FlowDialog } from './FlowDialog';
import { useFlow } from './flow';
import { chimeOn, setChime } from './chime';
import { useBatch } from './batch';
import { CastDialog, openCast } from './CastDialog';
import { resumeAgent } from './agent';
import { loadSeries, useCast } from './cast';
import { useEffect, useRef, useState } from 'react';
import { clock, dismiss, edit, get, offerRecovery, openProject, openSource, openTranslation, openVideo, patchCue, projectName, redo, removeCue, removeCues, saveProject, set, Tab, undo, useApp } from './store';
import { splitDst } from '../core/fit';
import { Icon, Menu } from './bits';
import { call } from './native';
import { DinoBrand } from './Dino';
import { JobStrip } from './Jobs';
import { Player } from './Player';
import { CueList } from './CueList';
import { Timeline } from './Timeline';
import { CuePanel, DubPanel, StylePanel, TimingPanel, TranslatePanel } from './Panels';
import { ExportDialog } from './ExportDialog';

const TABS: [Tab, string][] = [['cue', tx('Câu')], ['timing', tx('Căn giờ')], ['translate', tx('Dịch')], ['style', tx('Kiểu chữ')], ['dub', tx('Thuyết minh')]];

function Ask() {
  const ask = useApp((s) => s.ask), ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { if (ask) ref.current?.showModal(); }, [ask]);
  if (!ask) return null;
  const close = () => set({ ask: null });
  return (
    <dialog ref={ref} className="ask" onCancel={close}>
      <h2>{ask.title}</h2>{ask.body && <p>{ask.body}</p>}
      <footer>{!ask.options.some((o) => o.label === tx('Bỏ bản nháp')) && <button onClick={close}>{tx('Đóng')}</button>}
        {ask.options.map((o) => <button key={o.label} className={o.primary ? 'primary' : ''} onClick={() => { close(); o.run(); }}>{o.label}</button>)}</footer>
    </dialog>
  );
}

async function drop(files: File[]) {
  const paths = files.map((f) => window.native.pathOf(f)).filter(Boolean);
  const is = (r: RegExp) => paths.filter((p) => r.test(p));
  const [proj] = is(/\.phude$/i), subs = is(/\.(srt|vtt|ass|ssa|txt)$/i);
  if (proj) return openProject(proj);
  const [vid] = paths.filter((p) => !subs.includes(p));
  if (vid && !(await openVideo(vid))) return;
  if (!subs.length) return;
  if (subs.length === 1) {
    if (!get().src.length) return openSource(subs[0]);
    return set({ ask: { title: tx('File phụ đề này là gì?'), options: [{ label: tx('Phụ đề gốc'), run: () => openSource(subs[0]) }, { label: tx('Bản dịch'), primary: true, run: () => openTranslation(subs[0]) }] } });
  }
  set({ ask: { title: tx`${subs.length} file phụ đề này là gì?`, body: tx('Các phần của cùng một video sẽ được nối lại theo số trong tên file và tự đặt đúng chỗ.'), options: [
    ...(subs.length === 2 && !get().src.length ? [{ label: tx('Một gốc, một bản dịch'), run: async () => { const [a, b] = subs; await openSource(a); await openTranslation(b); } }] : []),
    ...(get().src.length ? [{ label: tx('Các phần của bản dịch'), run: () => openTranslation(subs) }] : []),
    { label: tx('Các phần của phụ đề gốc'), primary: true, run: () => openSource(subs) }] } });
}

function keys(e: KeyboardEvent) {
  const typing = /^(INPUT|TEXTAREA|SELECT)$/.test((e.target as HTMLElement).tagName) && (e.target as HTMLInputElement).type !== 'range' && (e.target as HTMLInputElement).type !== 'checkbox';
  if (document.querySelector('dialog[open]')) return;
  const k = e.key.toLowerCase();
  if (e.ctrlKey || e.metaKey) {
    if (k === 's') { e.preventDefault(); saveProject(e.shiftKey); }
    else if (k === 'o') { e.preventDefault(); openProject(); }
    else if (k === 'e' && get().video) { e.preventDefault(); set({ exporting: true }); }
    else if (k === 'z' || k === 'y') { e.preventDefault(); k === 'y' || e.shiftKey ? redo() : undo(); }
    return;
  }
  if (typing) return;
  const s = get(), sel = s.sel, cue = sel && (sel.track === 'src' ? s.src : s.dst).find((c) => c.id === sel.id);
  const fps = s.video?.fps || 25;
  const act: Record<string, () => void> = {
    ' ': () => clock.toggle(), ',': () => clock.seek(clock.t - 1000 / fps), '.': () => clock.seek(clock.t + 1000 / fps),
    arrowleft: () => clock.seek(clock.t - (e.shiftKey ? 5000 : 1000)), arrowright: () => clock.seek(clock.t + (e.shiftKey ? 5000 : 1000)),
    '[': () => { if (cue && clock.t < cue.end - 50) patchCue(sel!.track, cue.id, { start: Math.round(clock.t) }); },
    ']': () => { if (cue && clock.t > cue.start + 50) patchCue(sel!.track, cue.id, { end: Math.round(clock.t) }); },
    f: () => clock.fullscreen(), t: () => { if (s.video) set({ wide: !s.wide }); }, escape: () => { if (s.picked) set({ picked: null }); else if (s.wide) set({ wide: false }); },
    s: () => { if (cue && sel!.track === 'dst') edit({ dst: splitDst(s.dst, cue.id) }); },
    delete: () => { if (s.picked?.size) removeCues(s.picked); else if (cue) removeCue(sel!.track, cue.id); },
  };
  for (const [key, d] of [['arrowup', -1], ['arrowdown', 1]] as const)
    act[key] = () => { const l = sel?.track === 'dst' || !s.src.length ? s.dst : s.src, i = l.findIndex((c) => c.id === sel?.id), n = l[Math.max(0, i + d)]; if (n) { set({ sel: { track: l === s.dst ? 'dst' : 'src', id: n.id } }); clock.seek(n.start + 1); } };
  if (act[k]) { e.preventDefault(); act[k](); }
}

export function App() {
  const flow = useFlow((s) => s.open), [bell, setBell] = useState(chimeOn);
  const batch = useBatch((s) => s.open), cast = useCast((s) => s.open);
  const tab = useApp((s) => s.tab), toasts = useApp((s) => s.toasts), exporting = useApp((s) => s.exporting);
  const canUndo = useApp((s) => s.canUndo), canRedo = useApp((s) => s.canRedo), wide = useApp((s) => s.wide), video = useApp((s) => s.video), dirty = useApp((s) => s.dirty);
  useApp((s) => s.file);
  useEffect(() => {
    const over = (e: DragEvent) => e.preventDefault();
    const dropped = (e: DragEvent) => { e.preventDefault(); if (e.dataTransfer?.files.length) drop([...e.dataTransfer.files]); };
    addEventListener('keydown', keys); addEventListener('dragover', over); addEventListener('drop', dropped);
    document.documentElement.lang = getLang(); call('setLang', getLang());
    loadSeries().then(offerRecovery); resumeAgent().catch(() => {});
    return () => { removeEventListener('keydown', keys); removeEventListener('dragover', over); removeEventListener('drop', dropped); };
  }, []);
  return (
    <div className="app">
      <header className="top">
        <DinoBrand />
        <Menu label={tx('Mở')} items={[
          ['Video', tx('MP4, MKV, AVI và hầu hết định dạng khác'), () => openVideo()],
          [tx('Phụ đề gốc'), tx('SRT, VTT, ASS. Chia nhiều phần thì chọn hết cùng lúc'), () => openSource()],
          [tx('Bản dịch'), tx('Phụ đề đã dịch sẵn, hoặc file chữ mỗi dòng một câu'), () => openTranslation()],
          null,
          [tx('Dự án đã lưu'), tx('File .phude (Ctrl + O)'), () => openProject()],
          [tx('Nhiều tập'), tx('Từng bước cho cả loạt, dừng lại để bạn duyệt rồi mới xuất video'), () => useFlow.setState({ open: true })],
          [tx('Cả thư mục'), tx('Nghe, dịch và lưu phụ đề lần lượt cho mọi video, không dừng'), () => useBatch.setState({ open: true })],
        ]} />
        <button onClick={() => saveProject()} title="Ctrl + S">{tx('Lưu dự án')}</button>
        <button title={tx('Nhân vật và cách xưng hô, dùng chung cho mọi tập')} onClick={() => openCast()}>{tx('Nhân vật')}</button>
        <button className="icon" title={tx('Hoàn tác (Ctrl + Z)')} disabled={!canUndo} onClick={undo}><Icon n="undo" /></button>
        <button className="icon" title={tx('Làm lại (Ctrl + Y)')} disabled={!canRedo} onClick={redo}><Icon n="redo" /></button>
        <span className="name">{projectName()}{dirty ? tx(' (chưa lưu)') : ''}</span>
        <button className="icon" aria-pressed={bell} aria-label={tx('Chuông báo')} title={bell ? tx('Chuông báo khi xong việc: đang bật') : tx('Chuông báo khi xong việc: đang tắt')} onClick={() => { setChime(!bell); setBell(!bell); }}><Icon n={bell ? 'bell' : 'belloff'} /></button>
        <button className="primary" disabled={!video} title="Ctrl + E" onClick={() => set({ exporting: true })}>{tx('Xuất video')}</button>
      </header>
      <FlowBar />
      <JobStrip />
      <main className={wide ? 'wide' : ''}>
        <CueList />
        <Player />
        <aside className="side">
          <nav role="tablist">{TABS.map(([t, l]) => <button key={t} role="tab" aria-selected={t === tab} onClick={() => set({ tab: t })}>{l}</button>)}</nav>
          <div className="panel" key={tab}>{tab === 'cue' ? <CuePanel /> : tab === 'timing' ? <TimingPanel /> : tab === 'translate' ? <TranslatePanel /> : tab === 'style' ? <StylePanel /> : <DubPanel />}</div>
        </aside>
      </main>
      <Timeline />
      <div className="toasts" aria-live="polite">{toasts.map((t) => (
        <div key={t.id} className={`toast ${t.kind}`}><span>{t.text}</span>{t.action && <button className="link" onClick={() => { dismiss(t.id); t.action!.run(); }}>{t.action.label}</button>}<button className="icon" aria-label={tx('Đóng')} onClick={() => dismiss(t.id)}><Icon n="x" /></button></div>))}</div>
      {exporting && video && <ExportDialog />}
      {batch && <BatchDialog />}
      {flow && <FlowDialog />}
      {cast && <CastDialog />}
      <Ask />
    </div>
  );
}
