import { app, BrowserWindow, clipboard, dialog, ipcMain, Menu, powerSaveBlocker, protocol, safeStorage, session, shell } from 'electron';
import { createReadStream, promises as fs } from 'node:fs';
import { createHash } from 'node:crypto';
import { Readable } from 'node:stream';
import path from 'node:path';
import { Lang, setLang, tr } from '../src/core/i18n';
import { matchFolder } from '../src/core/folder';
import { analyzeAudio, Cancelled, pace, probe, run, running } from './ff';
import { CastReq, scanCast } from './cast';
import { checkUpdate, downloadUpdate, installUpdate } from './update';
import { rephrase, RephraseReq, translate, TranslateReq } from './translate';
import { cachedClips, listVoices, synthesize, TtsItem } from './tts';
import { asrInfo, Engine, freeOf, removeModel, setModelRoot, transcribe } from './asr';
import { agentApps, agentLink, agentOff, agentOn, agentSnippet, agentUnlink } from './agent';
import type { Reply } from '../src/core/agent';
import { buildDubTrack, detectEncoders, ExportJob, runExport } from './export';

const DEV = process.env.VITE_DEV_SERVER_URL;
protocol.registerSchemesAsPrivileged([{ scheme: 'media', privileges: { standard: true, secure: true, stream: true, supportFetchAPI: true, corsEnabled: true } }]);

let win: BrowserWindow | null = null;
let dirty = false, batching = false;
/** Chỉ những file người dùng đã mở (hoặc app tạo ra) mới được đọc qua media:// */
const allowed = new Set<string>();
const jobs = new Map<string, AbortController>();
const data = (...p: string[]) => path.join(app.getPath('userData'), ...p);
/** Mỗi tin gửi đi có số thứ tự, để giao diện nhận đủ mọi tin rồi mới coi một lệnh là xong. */
let sent = 0;
const send = (ch: string, ...a: unknown[]) => { if (!win || win.isDestroyed()) return false; win.webContents.send('tin', ++sent, ch, ...a); return true; };

const MIME: Record<string, string> = { '.mp4': 'video/mp4', '.m4v': 'video/mp4', '.mov': 'video/mp4', '.webm': 'video/webm', '.mkv': 'video/x-matroska', '.wav': 'audio/wav' };

async function serve(req: Request): Promise<Response> {
  const file = decodeURIComponent(new URL(req.url).pathname.slice(1));
  if (!allowed.has(file)) return new Response('', { status: 403 });
  const st = await fs.stat(file).catch(() => null);
  if (!st) return new Response('', { status: 404 });
  const m = /bytes=(\d*)-(\d*)/.exec(req.headers.get('range') ?? '');
  const start = m?.[1] ? +m[1] : m?.[2] ? Math.max(0, st.size - +m[2]) : 0;
  const end = m?.[1] && m[2] ? Math.min(+m[2], st.size - 1) : st.size - 1;
  if (start >= st.size) return new Response('', { status: 416, headers: { 'Content-Range': `bytes */${st.size}` } });
  const stream = createReadStream(file, { start, end, highWaterMark: 512 * 1024 });
  stream.on('error', () => {});
  return new Response(Readable.toWeb(stream) as any, {
    status: m ? 206 : 200,
    headers: {
      'Content-Type': MIME[path.extname(file).toLowerCase()] ?? 'video/mp4', 'Accept-Ranges': 'bytes', 'Access-Control-Allow-Origin': '*',
      'Content-Length': String(end - start + 1), ...(m ? { 'Content-Range': `bytes ${start}-${end}/${st.size}` } : {}),
    },
  });
}

/** Lỗi thường gặp của ổ đĩa, nói bằng lời thường thay vì mã lỗi. Lỗi khác giữ nguyên văn. */
function plain(e: any): string {
  const m = String(e?.message ?? e), code = e?.code ?? '';
  if (code === 'ENOSPC' || /No space left on device|ENOSPC|There is not enough space/i.test(m)) return 'Ổ đĩa đã đầy nên không ghi được. Xóa bớt file trên ổ đó rồi thử lại. Phần đã làm vẫn còn trong app.';
  if (/^(EACCES|EPERM|EBUSY|EROFS)$/.test(code) || /: Permission denied/i.test(m)) return 'Không ghi được file này. Có thể nó đang mở ở ứng dụng khác, hoặc thư mục không cho ghi. Thử lưu với tên khác.';
  if (code === 'ENOENT') return 'Không tìm thấy file. Có thể nó đã bị đổi tên, chuyển chỗ hoặc ổ đĩa đã rút ra.';
  return m;
}
/** Mọi lệnh trả {ok, value} hoặc {ok:false, error} để thông báo lỗi tới giao diện nguyên văn. */
function handle(name: string, fn: (...a: any[]) => unknown) {
  ipcMain.handle(name, async (_e, ...a) => {
    try { return { ok: true, value: await fn(...a), sent }; } catch (e: any) {
      return { ok: false, cancelled: e instanceof Cancelled || e?.name === 'AbortError', error: plain(e), sent };
    }
  });
}
async function job<T>(id: string, fn: (s: AbortSignal) => Promise<T>): Promise<T> {
  jobs.get(id)?.abort();
  const c = new AbortController();
  jobs.set(id, c);
  try { return await fn(c.signal); } finally { if (jobs.get(id) === c) jobs.delete(id); }
}

function decode(b: Buffer): string {
  if (b[0] === 0xff && b[1] === 0xfe) return new TextDecoder('utf-16le').decode(b);
  if (b[0] === 0xfe && b[1] === 0xff) return new TextDecoder('utf-16be').decode(b);
  try { return new TextDecoder('utf-8', { fatal: true }).decode(b); } catch { return new TextDecoder('windows-1258').decode(b); }
}

const VIDEO = ['mp4', 'mkv', 'mov', 'webm', 'avi', 'm4v', 'ts', 'm2ts', 'flv', 'wmv', 'mpg', 'mpeg', '3gp'];
const FILTERS = {
  video: [{ name: 'Video', extensions: VIDEO }, { name: 'Tất cả', extensions: ['*'] }],
  sub: [{ name: 'Phụ đề', extensions: ['srt', 'vtt', 'ass', 'ssa', 'txt'] }],
  project: [{ name: 'Dự án PhuDe Studio', extensions: ['phude'] }],
  series: [{ name: 'Bảng nhân vật PhuDe Studio', extensions: ['bangnv'] }],
  srt: [{ name: 'SubRip', extensions: ['srt'] }],
  mp4: [{ name: 'MP4', extensions: ['mp4'] }],
  mkv: [{ name: 'Matroska', extensions: ['mkv'] }],
  wav: [{ name: 'WAV', extensions: ['wav'] }],
};

const filtersOf = (k: keyof typeof FILTERS) => FILTERS[k].map((f) => ({ ...f, name: tr(f.name) }));
handle('pick', async (kind: keyof typeof FILTERS) => {
  const r = await dialog.showOpenDialog(win!, { properties: ['openFile'], filters: filtersOf(kind) });
  return r.canceled ? null : r.filePaths[0];
});
handle('pickMany', async (kind: keyof typeof FILTERS) => {
  const r = await dialog.showOpenDialog(win!, { properties: ['openFile', 'multiSelections'], filters: filtersOf(kind) });
  return r.canceled ? [] : r.filePaths;
});
handle('pickSave', async (kind: keyof typeof FILTERS, name: string) => {
  const r = await dialog.showSaveDialog(win!, { defaultPath: name, filters: filtersOf(kind) });
  return r.canceled ? null : r.filePath;
});
handle('pickDir', async (title: string) => {
  const r = await dialog.showOpenDialog(win!, { properties: ['openDirectory', 'createDirectory'], title });
  return r.canceled ? null : r.filePaths[0];
});
/** Nháy biểu tượng dưới thanh tác vụ cho tới khi người dùng quay lại. */
handle('flash', () => { if (win && !win.isFocused()) win.flashFrame(true); });
handle('readText', async (f: string) => {
  if ((await fs.stat(f)).size > 30e6) throw new Error('File phụ đề lớn bất thường (trên 30 MB).');
  return decode(await fs.readFile(f));
});
handle('writeText', async (f: string, text: string) => {
  // Ghi ra file tạm rồi đổi tên, để mất điện giữa chừng không hỏng dự án cũ
  try { await fs.writeFile(f + '.tmp', text, 'utf8'); await fs.rename(f + '.tmp', f); } catch (e) { await fs.rm(f + '.tmp', { force: true }).catch(() => {}); throw e; }
});
handle('autosave', async (text: string | null) => (text == null ? fs.rm(data('autosave.json'), { force: true }) : fs.writeFile(data('autosave.json'), text)));
handle('readAutosave', async () => fs.readFile(data('autosave.json'), 'utf8').catch(() => null));
handle('setDirty', (d: boolean) => { dirty = d; });
handle('openVideo', async (f: string) => {
  if (!(await fs.stat(f).catch(() => null))) throw new Error(`Không tìm thấy video: ${f}`);
  const info = await probe(f).catch(() => { throw new Error('Không đọc được video này. File có thể bị hỏng hoặc chép chưa xong. Thử mở bằng VLC để kiểm tra.'); });
  allowed.add(f);
  return info;
});
handle('analyze', (f: string, d: number) => job('analyze', (s) => analyzeAudio(f, d, s)));
handle('extractSub', async (f: string, i: number) => run(['-v', 'error', '-i', f, '-map', `0:s:${i}`, '-f', 'srt', '-']));
handle('proxy', (v: { path: string; size: number; duration: number }) => job('proxy', async (signal) => {
  await fs.mkdir(data('proxy'), { recursive: true });
  const out = data('proxy', createHash('sha1').update(v.path + v.size).digest('hex') + '.mp4');
  if (!(await fs.stat(out).catch(() => null))) {
    const tmp = out.replace('.mp4', '.part.mp4');
    await run(['-v', 'error', '-y', '-progress', 'pipe:1', '-i', v.path, '-map', '0:v:0', '-map', '0:a:0?', '-vf', "scale=-2:'min(720,ih)',format=yuv420p",
      '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '24', '-g', '48', '-c:a', 'aac', '-ac', '2', '-movflags', '+faststart', tmp], {
      signal, onOut: (b) => { const m = /out_time_us=(\d+)/.exec(b.toString()); if (m) send('progress', 'proxy', 'Tạo bản xem trước', +m[1] / 1000 / v.duration); },
    });
    await fs.rename(tmp, out);
  }
  allowed.add(out);
  return out;
}));

const keyFile = () => data('gemini.key');
const readKey = async () => { const b = await fs.readFile(keyFile()).catch(() => null); if (!b) return ''; try { return safeStorage.decryptString(b); } catch { return ''; } };
handle('hasKey', async () => !!(await readKey()));
handle('setKey', async (k: string) => {
  if (!k) return fs.rm(keyFile(), { force: true });
  if (!safeStorage.isEncryptionAvailable()) throw new Error('Máy này không mã hóa được key nên không lưu.');
  await fs.writeFile(keyFile(), safeStorage.encryptString(k));
});
handle('translate', (req: TranslateReq) => job('translate', async (s) => translate(req, await readKey(), s, (at, t, rough) => send('translated', at, t, rough), (text, p) => send('progress', 'translate', text, p))));
/** as: công việc đang chạy ở giao diện (dịch, hoặc chỉ nhận diện), để tiến độ và nút Dừng đi đúng chỗ. */
handle('scanCast', (as: 'cast' | 'translate', r: CastReq) => job(as, async (s) => {
  const tmp = await fs.mkdtemp(path.join(app.getPath('temp'), 'phude-xem-'));
  try { return await scanCast(r, await readKey(), tmp, s, (label, p) => send('progress', as, label, p)); } finally { await fs.rm(tmp, { recursive: true, force: true }); }
}));
handle('frame', async (video: string, ms: number) => {
  const out = path.join(app.getPath('temp'), `phude-hinh-${Date.now()}.jpg`);
  try {
    await run(['-v', 'error', '-y', '-ss', (Math.max(0, ms) / 1000).toFixed(3), '-i', video, '-map', '0:v:0', '-frames:v', '1', '-vf', "scale='min(1280,iw)':-2", '-q:v', '3', out]);
    return 'data:image/jpeg;base64,' + (await fs.readFile(out)).toString('base64');
  } finally { await fs.rm(out, { force: true }); }
});
handle('rephrase', (r: RephraseReq) => job('rephrase', async (s) => rephrase(r, await readKey(), s)));
handle('exists', async (f: string) => !!(await fs.stat(f).catch(() => null)));
/** Nối vài câu thoại thành một mẫu giọng ngắn. ranges: [bắt đầu, kết thúc] tính bằng ms. */
handle('voice', async (video: string, ranges: [number, number][]) => {
  const out = path.join(app.getPath('temp'), `phude-giong-${Date.now()}.aac`);
  try {
    await run(['-v', 'error', '-y', ...ranges.flatMap(([a, b]) => ['-ss', (a / 1000).toFixed(3), '-t', ((b - a) / 1000).toFixed(3), '-i', video]),
      '-filter_complex', `${ranges.map((_, i) => `[${i}:a:0]aresample=16000,aformat=channel_layouts=mono[a${i}]`).join(';')};${ranges.map((_, i) => `[a${i}]`).join('')}concat=n=${ranges.length}:v=0:a=1,dynaudnorm=f=200:p=0.8[o]`, '-map', '[o]', '-c:a', 'aac', '-b:a', '40k', '-f', 'adts', out]);
    return 'data:audio/aac;base64,' + (await fs.readFile(out)).toString('base64');
  } finally { await fs.rm(out, { force: true }); }
});
handle('pickImage', async () => {
  const r = await dialog.showOpenDialog(win!, { properties: ['openFile'], filters: [{ name: tr('Ảnh'), extensions: ['jpg', 'jpeg', 'png', 'webp', 'gif', 'bmp'] }] });
  if (r.canceled) return null;
  const f = r.filePaths[0], ext = path.extname(f).slice(1).toLowerCase();
  if ((await fs.stat(f)).size > 30e6) throw new Error('Ảnh này quá lớn (trên 30 MB).');
  return `data:image/${ext === 'jpg' ? 'jpeg' : ext};base64,${(await fs.readFile(f)).toString('base64')}`;
});
const seriesFile = (id: string) => { if (!/^\w+$/.test(id)) throw new Error('Mã bảng không hợp lệ'); return data('series', id + '.json'); };
handle('setLang', (l: Lang) => { setLang(l); });
handle('reload', () => { win?.webContents.reload(); });
handle('version', () => app.getVersion());
handle('updateCheck', () => checkUpdate());
handle('updateDownload', () => job('update', (s) => downloadUpdate(s, (label, p) => send('progress', 'update', label, p))));
handle('updateInstall', () => installUpdate());
handle('seriesAll', async () => {
  const out: unknown[] = [];
  for (const f of await fs.readdir(data('series')).catch(() => [] as string[]))
    if (f.endsWith('.json')) try { out.push(JSON.parse(await fs.readFile(data('series', f), 'utf8'))); } catch { /* bỏ qua file hỏng, không xóa */ }
  return out;
});
handle('seriesSave', async (s: { id: string }) => {
  const f = seriesFile(s.id);
  await fs.mkdir(data('series'), { recursive: true });
  await fs.writeFile(f + '.tmp', JSON.stringify(s)); await fs.rename(f + '.tmp', f);
});
handle('seriesRemove', (id: string) => fs.rm(seriesFile(id), { force: true }));
handle('tts', (items: TtsItem[]) => job('tts', (s) => synthesize(items, data('voices'), s,
  (c) => { allowed.add(c.file); send('clip', c); }, (k, m) => send('clipFail', k, m))));
handle('cachedClips', async (keys: string[]) => { const c = await cachedClips(keys, data('voices')); c.forEach((x) => allowed.add(x.file)); return c; });
handle('voices', listVoices);
handle('cancel', (id: string) => jobs.get(id)?.abort());

const tmpDirs = new Map<string, string>();
handle('exportBegin', async () => {
  const d = await fs.mkdtemp(path.join(app.getPath('temp'), 'phude-'));
  const id = path.basename(d);
  tmpDirs.set(id, d);
  return id;
});
handle('exportFrame', (id: string, name: string, png: Uint8Array) => {
  if (!/^\d+\.png$/.test(name)) throw new Error('Tên khung không hợp lệ');
  return fs.writeFile(path.join(tmpDirs.get(id)!, name), png);
});
handle('exportEnd', async (id: string) => {
  const d = tmpDirs.get(id);
  if (d) await fs.rm(d, { recursive: true, force: true });
  tmpDirs.delete(id);
});
handle('exportRun', (id: string, j: ExportJob) => job('export', (s) => runExport(j, tmpDirs.get(id)!, s, (stage, p) => { send('progress', 'export', stage, p); win?.setProgressBar(p); })
  .finally(() => win?.setProgressBar(-1))));
handle('exportDub', (id: string, dub: any, duration: number, out: string) => job('export', (s) =>
  buildDubTrack(dub, duration, out, tmpDirs.get(id)!, s, (p) => send('progress', 'export', 'Ghép giọng đọc', p))));
handle('asrInfo', (e: Engine, careful: boolean) => asrInfo(e, careful));
handle('asrRemove', (e: Engine, careful: boolean) => removeModel(e, careful));
handle('asrFolder', async () => {
  const r = await dialog.showOpenDialog(win!, { properties: ['openDirectory', 'createDirectory'], title: tr('Chọn nơi lưu mô hình nghe') });
  if (!r.canceled) await setModelRoot(r.filePaths[0]);
});
handle('asr', (o: Parameters<typeof transcribe>[0]) => job('asr', async (s) => {
  const tmp = await fs.mkdtemp(path.join(app.getPath('temp'), 'phude-nghe-'));
  try { await transcribe(o, tmp, s, (label, p) => { send('progress', 'asr', label, p); win?.setProgressBar(p); }, (i, w) => send('heard', i, w)); }
  finally { win?.setProgressBar(-1); await fs.rm(tmp, { recursive: true, force: true }); }
}));
handle('scanFolder', async (dir: string | null, langName: string, to: string) => {
  if (!dir) {
    const r = await dialog.showOpenDialog(win!, { properties: ['openDirectory'], title: tr('Chọn thư mục chứa video') });
    if (r.canceled) return null;
    dir = r.filePaths[0];
  }
  const files: { rel: string; size: number }[] = [];
  const walk = async (sub: string, depth: number) => {
    for (const d of await fs.readdir(path.join(dir!, sub), { withFileTypes: true }).catch(() => [])) {
      const rel = sub ? `${sub}/${d.name}` : d.name;
      if (d.isDirectory()) { if (depth < 3 && !/^[.$]|^node_modules$/.test(d.name)) await walk(rel, depth + 1); }
      else if (d.isFile()) files.push({ rel, size: (await fs.stat(path.join(dir!, rel)).catch(() => null))?.size ?? 0 });
      if (files.length > 20000) throw new Error('Thư mục này có quá nhiều file. Chọn đúng thư mục chứa phim.');
    }
  };
  await walk('', 0);
  const full = (r: string | null) => r && path.join(dir!, r);
  return { dir, free: await freeOf(dir), list: matchFolder(files, langName, to).map((f) => ({ ...f, path: full(f.rel)!, srt: full(f.srt), done: full(f.done) })) };
});
let awake = -1;
handle('batchMode', (m: 'gentle' | 'full' | null) => {
  pace.mode = m;
  if (awake >= 0) powerSaveBlocker.stop(awake);
  awake = m ? powerSaveBlocker.start('prevent-app-suspension') : -1;
  batching = !!m;
});
let encoders: Promise<string[]> | null = null;
handle('encoders', () => (encoders ??= detectEncoders()));
handle('reveal', (f: string) => shell.showItemInFolder(f));

/** Lời gọi từ app AI bên ngoài: dự án nằm ở giao diện nên chuyển sang đó làm rồi chờ trả lời. */
const asks = new Map<number, (r: Reply) => void>();
let askId = 0;
const askUi = (client: string, tool: string, args: unknown) => new Promise<Reply>((ok) => {
  const id = ++askId, end = (r: Reply) => { clearTimeout(t); asks.delete(id); ok(r); };
  const t = setTimeout(() => end({ error: true, text: 'PhuDe Studio did not answer in time. It may be reloading or showing a dialog. Try again.' }), 45000);
  asks.set(id, end);
  if (!send('agent', id, client, tool, args)) end({ error: true, text: 'PhuDe Studio is closing.' });
});
handle('agentReply', (id: number, r: Reply) => asks.get(id)?.(r));
handle('copy', (t: string) => clipboard.writeText(t));
handle('paste', () => clipboard.readText());
handle('agentOn', (on: boolean) => (on ? agentOn(askUi) : agentOff()));
handle('agentApps', agentApps);
handle('agentLink', agentLink);
handle('agentUnlink', agentUnlink);
handle('agentSnippet', agentSnippet);

async function cleanup() {
  const old = Date.now() - 14 * 864e5;
  for (const dir of ['proxy', 'voices'])
    for (const f of await fs.readdir(data(dir)).catch(() => [] as string[])) {
      const st = await fs.stat(data(dir, f)).catch(() => null);
      if (st && st.mtimeMs < (dir === 'voices' ? old - 60 * 864e5 : old)) await fs.rm(data(dir, f), { force: true }).catch(() => {});
    }
}

function create() {
  win = new BrowserWindow({
    width: 1440, height: 900, minWidth: 1080, minHeight: 680, backgroundColor: '#26303d', show: false, title: 'PhuDe Studio',
    icon: path.join(__dirname, '../build/icon.png'),
    webPreferences: { preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, sandbox: true, backgroundThrottling: false, spellcheck: false },
  });
  Menu.setApplicationMenu(null);
  // Giao diện nạp lại thì đếm tin từ đầu
  win.webContents.on('did-start-loading', () => { sent = 0; });
  win.once('ready-to-show', () => win?.show());
  win.webContents.setWindowOpenHandler(({ url }) => { if (url.startsWith('https://')) shell.openExternal(url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  if (DEV) win.webContents.on('before-input-event', (_e, i) => { if (i.key === 'F12' && i.type === 'keyDown') win?.webContents.toggleDevTools(); });
  win.on('close', (e) => {
    if (batching && dialog.showMessageBoxSync(win!, { type: 'question', buttons: [tr('Ở lại'), tr('Thoát')], defaultId: 0, cancelId: 0, message: tr('Đang làm phụ đề cả thư mục.'), detail: tr('Thoát thì dừng lại. Tập đã xong vẫn còn, lần sau chọn lại thư mục để làm tiếp.') }) === 0) return e.preventDefault();
    if (!dirty) return;
    const r = dialog.showMessageBoxSync(win!, {
      type: 'question', buttons: [tr('Ở lại'), tr('Thoát không lưu')], defaultId: 0, cancelId: 0,
      message: tr('Dự án có thay đổi chưa lưu.'), detail: tr('Bản nháp vẫn được giữ lại và có thể khôi phục ở lần mở sau.'),
    });
    if (r === 0) e.preventDefault();
  });
  win.on('closed', () => { win = null; });
  if (DEV) win.loadURL(DEV); else win.loadFile(path.join(__dirname, '../dist/index.html'));
}

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => { if (win?.isMinimized()) win.restore(); win?.focus(); });
  // Bản chạy từ mã nguồn dùng mã riêng, kẻo Windows lẫn lối tắt của nó với app đã cài
  app.setAppUserModelId('com.ryantran.phudestudio' + (app.isPackaged ? '' : '.dev'));
  app.whenReady().then(() => {
    protocol.handle('media', serve);
    session.defaultSession.setPermissionRequestHandler((_w, p, cb) => cb(['local-fonts', 'notifications', 'fullscreen'].includes(p as string)));
    session.defaultSession.setPermissionCheckHandler((_w, p) => ['local-fonts', 'notifications'].includes(p as string));
    create();
    cleanup();
  });
  app.on('window-all-closed', () => app.quit());
  app.on('before-quit', () => { agentOff(); for (const p of running) p.kill('SIGKILL'); });
}
