import { useEffect, useRef } from 'react';
import { clock, dismiss, edit, get, offerRecovery, openProject, openSource, openTranslation, openVideo, patchCue, projectName, redo, removeCue, saveProject, set, Tab, undo, useApp } from './store';
import { splitDst } from '../core/fit';
import { call } from './native';
import { Icon } from './bits';
import { DinoBrand } from './Dino';
import { Player } from './Player';
import { CueList } from './CueList';
import { Timeline } from './Timeline';
import { CuePanel, DubPanel, StylePanel, TimingPanel, TranslatePanel } from './Panels';
import { ExportDialog } from './ExportDialog';

const TABS: [Tab, string][] = [['cue', 'Câu'], ['timing', 'Căn giờ'], ['translate', 'Dịch'], ['style', 'Kiểu chữ'], ['dub', 'Thuyết minh']];

function Ask() {
  const ask = useApp((s) => s.ask), ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { if (ask) ref.current?.showModal(); }, [ask]);
  if (!ask) return null;
  const close = () => set({ ask: null });
  return (
    <dialog ref={ref} className="ask" onCancel={close}>
      <h2>{ask.title}</h2>{ask.body && <p>{ask.body}</p>}
      <footer>{!ask.options.some((o) => /^Bỏ/.test(o.label)) && <button onClick={close}>Đóng</button>}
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
  if (vid) await Promise.race([openVideo(vid), new Promise((r) => setTimeout(r, 1500))]);
  if (!subs.length) return;
  if (!get().src.length) { await openSource(subs[0]); if (subs[1]) await openTranslation(subs[1]); return; }
  set({ ask: { title: 'File phụ đề này là gì?', options: [{ label: 'Phụ đề gốc', run: () => openSource(subs[0]) }, { label: 'Bản dịch', primary: true, run: () => openTranslation(subs[0]) }] } });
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
    s: () => { if (cue && sel!.track === 'dst') edit({ dst: splitDst(s.dst, cue.id) }); },
    delete: () => { if (cue) removeCue(sel!.track, cue.id); },
  };
  for (const [key, d] of [['arrowup', -1], ['arrowdown', 1]] as const)
    act[key] = () => { const l = sel?.track === 'dst' || !s.src.length ? s.dst : s.src, i = l.findIndex((c) => c.id === sel?.id), n = l[Math.max(0, i + d)]; if (n) { set({ sel: { track: l === s.dst ? 'dst' : 'src', id: n.id } }); clock.seek(n.start + 1); } };
  if (act[k]) { e.preventDefault(); act[k](); }
}

export function App() {
  const tab = useApp((s) => s.tab), busy = useApp((s) => s.busy), toasts = useApp((s) => s.toasts), exporting = useApp((s) => s.exporting);
  const canUndo = useApp((s) => s.canUndo), canRedo = useApp((s) => s.canRedo), video = useApp((s) => s.video), dirty = useApp((s) => s.dirty);
  useApp((s) => s.file);
  useEffect(() => {
    const over = (e: DragEvent) => e.preventDefault();
    const dropped = (e: DragEvent) => { e.preventDefault(); if (e.dataTransfer?.files.length) drop([...e.dataTransfer.files]); };
    addEventListener('keydown', keys); addEventListener('dragover', over); addEventListener('drop', dropped);
    offerRecovery();
    return () => { removeEventListener('keydown', keys); removeEventListener('dragover', over); removeEventListener('drop', dropped); };
  }, []);
  const jobs = Object.values(busy).filter((b) => b.job !== 'export');
  return (
    <div className="app">
      <header className="top">
        <DinoBrand />
        <button onClick={() => openVideo()}>Mở video</button>
        <button className="tint-src" onClick={() => openSource()}>Phụ đề gốc</button>
        <button className="tint-dst" onClick={() => openTranslation()}>Bản dịch</button>
        <i className="bar" />
        <button onClick={() => openProject()}>Mở dự án</button>
        <button onClick={() => saveProject()} title="Ctrl + S">Lưu dự án</button>
        <button className="icon" title="Hoàn tác (Ctrl + Z)" disabled={!canUndo} onClick={undo}><Icon n="undo" /></button>
        <button className="icon" title="Làm lại (Ctrl + Y)" disabled={!canRedo} onClick={redo}><Icon n="redo" /></button>
        <span className="name">{projectName()}{dirty ? ' (chưa lưu)' : ''}</span>
        {jobs.map((b) => <span key={b.job} className="job" role="status">{b.label}{b.p != null && <progress value={b.p} max={1} />}<button className="icon" aria-label="Dừng" title="Dừng" onClick={() => call('cancel', b.job)}><Icon n="x" /></button></span>)}
        <button className="primary" disabled={!video} title="Ctrl + E" onClick={() => set({ exporting: true })}>Xuất video</button>
      </header>
      <main>
        <CueList />
        <Player />
        <aside className="side">
          <nav role="tablist">{TABS.map(([t, l]) => <button key={t} role="tab" aria-selected={t === tab} onClick={() => set({ tab: t })}>{l}</button>)}</nav>
          <div className="panel" key={tab}>{tab === 'cue' ? <CuePanel /> : tab === 'timing' ? <TimingPanel /> : tab === 'translate' ? <TranslatePanel /> : tab === 'style' ? <StylePanel /> : <DubPanel />}</div>
        </aside>
      </main>
      <Timeline />
      <div className="toasts" aria-live="polite">{toasts.map((t) => (
        <div key={t.id} className={`toast ${t.kind}`}><span>{t.text}</span>{t.action && <button className="link" onClick={() => { dismiss(t.id); t.action!.run(); }}>{t.action.label}</button>}<button className="icon" aria-label="Đóng" onClick={() => dismiss(t.id)}><Icon n="x" /></button></div>))}</div>
      {exporting && video && <ExportDialog />}
      <Ask />
    </div>
  );
}
