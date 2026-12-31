// Thử tự cập nhật với máy chủ giả, và xuất/nhập bảng nhân vật. Dùng: npm run build && node tests/update.mjs <thư mục tạm>
import { _electron } from 'playwright-core';
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path'; import crypto from 'node:crypto';
const D = path.resolve(process.argv[2]), U = path.join(D, 'user-up'); fs.rmSync(U, { recursive: true, force: true }); fs.mkdirSync(path.join(U, 'series'), { recursive: true });
fs.rmSync(path.join(process.env.HOME, '.cache', 'phude-test-updater'), { recursive: true, force: true });
fs.writeFileSync(path.join(U, 'series', 'c1.json'), JSON.stringify({ id: 'c1', name: 'My Show', keys: ['my show'], chars: [{ id: 'a', name: 'Bin' }, { id: 'b', name: 'Lee' }], rels: [{ from: 'a', to: 'b', self: 'con', call: 'thầy' }], moved: {} }));
const exe = crypto.randomBytes(30e6), sha = crypto.createHash('sha512').update(exe).digest('base64'); let newer = false, bad = true;
const srv = http.createServer((q, r) => { if (/^\/latest(-linux)?\.yml/.test(q.url)) return r.end(`version: ${newer ? '99.0.0' : '0.0.1'}\nfiles:\n  - url: a.exe\n    sha512: ${sha}\n    size: ${exe.length}\npath: a.exe\nsha512: ${sha}\nreleaseNotes: "<p>Có <b>gì đó</b> mới</p>"\nreleaseDate: '2026-12-30T00:00:00.000Z'\n`); if (q.url.startsWith('/a.exe') && !q.url.includes('blockmap')) { r.setHeader('Content-Length', exe.length); return r.end(bad ? Buffer.alloc(exe.length) : exe); } r.statusCode = 404; r.end(); }).listen(0);
const url = `http://127.0.0.1:${srv.address().port}`; fs.writeFileSync('dev-app-update.yml', `provider: generic\nurl: ${url}\nupdaterCacheDirName: phude-test-updater\n`);
const must = (ok, m) => { console.log(ok ? 'OK  ' : 'FAIL', m); if (!ok) process.exitCode = 1; };
const app = await _electron.launch({ args: ['.', '--no-sandbox', '--lang=vi', `--user-data-dir=${U}`], env: { ...process.env, PHUDE_UPDATE_URL: url, NO_PROXY: '127.0.0.1', no_proxy: '127.0.0.1' } });
try {
  const page = await app.firstWindow(), errs = []; page.on('pageerror', (e) => errs.push(e.message)); await page.setViewportSize({ width: 1080, height: 680 });
  const shot = (n) => page.screenshot({ path: path.join(D, `up-${n}.png`) });
  await page.locator('.version').click(); await page.locator('.toast', { hasText: 'Đang dùng bản mới nhất' }).waitFor({ timeout: 8000 }); must(/^Bản \d/.test(await page.locator('.version').innerText()), 'hiện số phiên bản, báo đang mới nhất');
  newer = true; await page.locator('.version').click(); await page.locator('dialog.ask').waitFor(); await shot('co-ban-moi'); must((await page.locator('dialog.ask').innerText()).includes('Có gì đó mới'), 'báo bản mới kèm ghi chú, đã bỏ thẻ HTML');
  await page.getByRole('button', { name: 'Tải bản mới' }).click(); await page.locator('.toast.error').waitFor({ timeout: 30000 }); must((await page.locator('.toast.error').innerText()).includes('không khớp mã kiểm tra'), 'file bị sửa thì từ chối');
  bad = false; await page.locator('.update').click(); await page.getByRole('button', { name: 'Tải bản mới' }).click(); await page.getByRole('button', { name: 'Cài và mở lại' }).waitFor({ timeout: 30000 }); must(true, 'tải xong mới hỏi cài'); await shot('tai-xong');
  await page.locator('dialog.ask').getByRole('button', { name: 'Đóng' }).click(); await page.locator('.update').click(); must(await page.getByRole('button', { name: 'Cài và mở lại' }).isVisible(), 'để sau vẫn cài được, không tải lại'); await page.locator('dialog.ask').getByRole('button', { name: 'Đóng' }).click();
  const file = path.join(D, 'bang.bangnv'); await app.evaluate(({ dialog }, f) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: f }); dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [f] }); }, file);
  await page.getByRole('button', { name: 'Nhân vật', exact: true }).click(); await page.locator('.cast header select').selectOption({ label: 'My Show' }); await page.getByRole('button', { name: 'Xuất', exact: true }).click(); await page.waitForTimeout(500); must(fs.existsSync(file), 'xuất bảng ra file'); await shot('bang');
  await page.getByRole('button', { name: 'Nhập', exact: true }).click(); await page.getByRole('button', { name: 'Để thành bảng riêng' }).click(); await page.waitForTimeout(700); must((await page.locator('.cast header select option:checked').innerText()) === 'My Show (nhập)' && (await page.locator('.who b').count()) === 2, 'nhập thành bảng riêng');
  await page.getByRole('button', { name: 'Nhập', exact: true }).click(); await page.getByRole('button', { name: 'Gộp vào bảng của tôi' }).click(); await page.waitForTimeout(700); must((await page.locator('.who b').count()) === 2 && fs.readdirSync(path.join(U, 'series')).length === 2, 'gộp không tạo trùng');
  must(!errs.length, 'không có lỗi giao diện ' + errs.join(';'));
} finally { await app.close(); srv.close(); fs.rmSync('dev-app-update.yml', { force: true }); }
