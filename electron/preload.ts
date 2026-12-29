import { contextBridge, ipcRenderer, webUtils } from 'electron';

const EVENTS = ['progress', 'translated', 'clip', 'clipFail', 'heard'];
contextBridge.exposeInMainWorld('native', {
  call: (name: string, ...a: unknown[]) => ipcRenderer.invoke(name, ...a),
  on: (ch: string, cb: (...a: any[]) => void) => {
    if (!EVENTS.includes(ch)) return () => {};
    const f = (_e: unknown, ...a: unknown[]) => cb(...a);
    ipcRenderer.on(ch, f);
    return () => ipcRenderer.removeListener(ch, f);
  },
  pathOf: (f: File) => webUtils.getPathForFile(f),
});
