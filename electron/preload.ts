import { contextBridge, ipcRenderer, webUtils } from 'electron';

const subs = new Map<string, Set<(...a: unknown[]) => void>>();
let seen = 0, waiting: { upto: number; go: () => void }[] = [];
ipcRenderer.on('tin', (_e, n: number, ch: string, ...a: unknown[]) => {
  for (const f of [...(subs.get(ch) ?? [])]) try { f(...a); } catch (e) { console.error(e); }
  seen = n;
  waiting = waiting.filter((w) => (w.upto <= n ? (w.go(), false) : true));
});

contextBridge.exposeInMainWorld('native', {
  /** Câu trả lời có thể tới trước những tin gửi trong lúc làm: chờ nhận đủ tin rồi mới báo xong. */
  call: async (name: string, ...a: unknown[]) => {
    const r = await ipcRenderer.invoke(name, ...a);
    if (r.sent > seen) await new Promise<void>((go) => { const t = setTimeout(go, 3000); waiting.push({ upto: r.sent, go: () => { clearTimeout(t); go(); } }); });
    return r;
  },
  on: (ch: string, cb: (...a: unknown[]) => void) => {
    const s = subs.get(ch) ?? new Set();
    subs.set(ch, s.add(cb));
    return () => { s.delete(cb); };
  },
  pathOf: (f: File) => webUtils.getPathForFile(f),
});
