import { app, BrowserWindow } from 'electron';
import { AppUpdater, autoUpdater, CancellationToken, NsisUpdater } from 'electron-updater';
import { Cancelled } from './ff';

export interface UpdateInfo { version: string; notes: string }
let up: AppUpdater | null = null, ready = '';

/** Chỉ bản đã cài mới tự cập nhật. Khi chạy từ mã nguồn, đặt PHUDE_UPDATE_URL để thử với máy chủ riêng. */
function updater(): AppUpdater | null {
  if (up) return up;
  const test = !app.isPackaged && process.env.PHUDE_UPDATE_URL;
  if (test) { up = new NsisUpdater({ provider: 'generic', url: test }); up.forceDevUpdateConfig = true; } else if (app.isPackaged && process.platform === 'win32') up = autoUpdater;
  if (!up) return null;
  up.autoDownload = false; up.autoInstallOnAppQuit = false; up.allowPrerelease = false; up.logger = null;
  up.on('error', () => {}); // lỗi đã được báo qua lời gọi bên dưới
  return up;
}
const plain = (n: unknown) => (typeof n === 'string' ? n : '').replace(/<(br|\/p|\/li|\/h\d)[^>]*>/gi, '\n').replace(/<[^>]+>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&').replace(/\n\s*\n+/g, '\n').trim().slice(0, 700);

/** null: đang dùng bản mới nhất, hoặc bản này không tự cập nhật được. */
export async function checkUpdate(): Promise<UpdateInfo | null> {
  const u = updater();
  if (!u) return null;
  try {
    const r = await u.checkForUpdates();
    return r?.isUpdateAvailable ? { version: r.updateInfo.version, notes: plain(r.updateInfo.releaseNotes) } : null;
  } catch (e: any) {
    const m = String(e?.message ?? e);
    throw new Error(/latest\.yml|404/.test(m) ? 'Bản mới nhất trên GitHub chưa kèm thông tin cập nhật (latest.yml).' : 'Không kiểm tra được bản mới. Xem lại kết nối mạng.');
  }
}
export async function downloadUpdate(signal: AbortSignal, onP: (label: string, p: number) => void) {
  const u = updater(), token = new CancellationToken();
  if (!u) throw new Error('Bản này không tự cập nhật được.');
  const stop = () => token.cancel(), tick = (i: { percent: number; transferred: number; total: number }) => onP(`Đang tải bản mới, ${Math.round(i.transferred / 1048576)}/${Math.round(i.total / 1048576)} MB`, i.percent / 100);
  signal.addEventListener('abort', stop); u.on('download-progress', tick);
  try { ready = (await u.downloadUpdate(token))[0]; } catch (e: any) {
    if (signal.aborted) throw new Cancelled();
    throw new Error(/sha512|checksum/i.test(String(e?.message)) ? 'File tải về không khớp mã kiểm tra nên đã bỏ. Thử lại sau.' : 'Tải bản mới bị ngắt. Bấm lại để tải tiếp.');
  } finally { signal.removeEventListener('abort', stop); u.off('download-progress', tick); }
  return ready;
}
/** Đóng app, cài đè lặng lẽ vào đúng chỗ cũ, rồi mở lại. */
export function installUpdate() {
  if (!ready || !updater()) throw new Error('Chưa tải bản mới.');
  setImmediate(() => { BrowserWindow.getAllWindows().forEach((w) => w.removeAllListeners('close')); updater()!.quitAndInstall(true, true); });
}
