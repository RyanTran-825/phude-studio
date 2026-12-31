import { tr, tx } from '../core/i18n';
declare global {
  interface Window {
    native: {
      call(name: string, ...a: unknown[]): Promise<{ ok: true; value: any } | { ok: false; cancelled: boolean; error: string }>;
      on(ch: string, cb: (...a: any[]) => void): () => void;
      pathOf(f: File): string;
    };
    queryLocalFonts?: () => Promise<{ family: string }[]>;
  }
}
export class Cancel extends Error {}
export async function call<T = any>(name: string, ...a: unknown[]): Promise<T> {
  const r = await window.native.call(name, ...a);
  if (r.ok) return r.value as T;
  throw r.cancelled ? new Cancel(tx('Đã hủy')) : Object.assign(new Error(tr(r.error)), { raw: r.error });
}
export const on = (ch: string, cb: (...a: any[]) => void) => window.native.on(ch, cb);
export const mediaUrl = (f: string) => `media://file/${encodeURIComponent(f)}`;
export const baseName = (f: string) => f.replace(/^.*[\\/]/, '').replace(/\.[^.]+$/, '');
export const dirName = (f: string) => f.replace(/[\\/][^\\/]*$/, '');
export const sepOf = (f: string) => (f.includes('\\') ? '\\' : '/');
