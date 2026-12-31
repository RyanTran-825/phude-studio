// Thử chế độ cả thư mục trên app thật (nghe thật, dịch giả lập).
// Dùng: npm run build && node tests/batch.mjs <thư mục có phim.mp4, on.mp4, goc_lech.srt và user-asr đã có mô hình>
import { _electron } from 'playwright-core';
import fs from 'node:fs'; import path from 'node:path'; import { execFileSync, execSync } from 'node:child_process';
const D = path.resolve(process.argv[2]), S = path.join(D, 'loạt phim', 'Mùa 1');
fs.rmSync(path.dirname(S), { recursive: true, force: true }); fs.mkdirSync(S, { recursive: true });
const ff = (...a) => execFileSync('ffmpeg', ['-v', 'error', '-y', ...a]);
fs.copyFileSync(path.join(D, 'phim.mp4'), path.join(S, 'Tập 1.mp4'));
fs.copyFileSync(path.join(D, 'phim.mp4'), path.join(S, 'Tập 2.mp4')); fs.copyFileSync(path.join(D, 'goc_lech.srt'), path.join(S, 'Tập 2.srt'));
ff('-i', path.join(D, 'phim.mp4'), '-i', path.join(D, 'goc_lech.srt'), '-map', '0', '-map', '1', '-c', 'copy', '-c:s', 'srt', '-metadata:s:s:0', 'language=eng', path.join(S, 'Tập 3.mkv'));
fs.writeFileSync(path.join(S, 'Tập 4.mkv'), 'hỏng');
fs.copyFileSync(path.join(D, 'on.mp4'), path.join(S, 'Tập 10.mp4'));
fs.copyFileSync(path.join(D, 'phim.mp4'), path.join(S, 'Tập 11.mp4')); fs.writeFileSync(path.join(S, 'Tập 11.vi.srt'), 'của người dùng');
const app = await _electron.launch({ args: ['.', '--no-sandbox', '--lang=vi', `--user-data-dir=${path.join(D, 'user-asr')}`] });
const page = await app.firstWindow(), errs = []; page.on('pageerror', (e) => errs.push(e.message)); await page.setViewportSize({ width: 1080, height: 680 });
const menu = async (n) => { await page.getByRole('button', { name: 'Mở', exact: true }).click(); await page.locator('[role=menuitem]').filter({ has: page.getByText(n, { exact: true }) }).click(); };
await app.evaluate(({ dialog }, dir) => {
  dialog.showMessageBoxSync = () => 1; dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [dir] });
  globalThis.fetch = async (_u, init) => { await new Promise((r) => setTimeout(r, 300)); const q = init.body.get('q'); return Response.json([q.split('\n').map((l, i, a) => ['Dịch: ' + l + (i < a.length - 1 ? '\n' : ''), l])]); };
}, path.dirname(S));
const shot = (n) => page.screenshot({ path: path.join(D, `batch-${n}.png`) }), log = (...a) => console.log(new Date().toISOString().slice(14, 19), ...a);
await page.waitForTimeout(1500); const ask = page.locator('dialog.ask'); if (await ask.isVisible().catch(() => false)) await ask.getByRole('button').last().click();
const begin = page.getByRole('button', { name: /^Bắt đầu \d+ video/ });
const list = async () => (await page.locator('.batch-list li').allInnerTexts()).map((t) => t.replace(/\n+/g, ' | '));
await menu('Cả thư mục'); await page.getByRole('button', { name: 'Chọn thư mục' }).click(); await begin.waitFor(); await shot('chon'); log(await begin.innerText()); console.log((await list()).join('\n'));
await page.getByRole('radio', { name: 'Thêm video kèm phụ đề' }).click();
await begin.click(); await page.locator('.working', { hasText: 'Nghe lượt 2' }).waitFor({ timeout: 500000 }).catch(async (e) => { await shot('ket'); console.log(await page.locator('.batch').innerText()); throw e; }); await shot('chay');
log('độ ưu tiên (nice) của tiến trình nghe:', execSync("ps -eo ni,args | grep 'utility-sub-type=node' | grep -v grep | awk '{print $1}'").toString().trim().split('\n').join(','));
await page.getByRole('button', { name: 'Dừng' }).click(); await begin.waitFor(); log('dừng:', (await list())[0]);
await begin.click(); const poll = setInterval(() => shot('chay2').catch(() => {}), 15000);
await page.locator('.batch footer', { hasText: 'Xong' }).waitFor({ timeout: 2400000 }); clearInterval(poll); await shot('xong'); log(await page.locator('.batch footer .muted').innerText()); console.log((await list()).join('\n'));
const files = fs.readdirSync(S).sort(); console.log(files.join('\n')); console.log('file của người dùng còn nguyên:', fs.readFileSync(path.join(S, 'Tập 11.vi.srt'), 'utf8') === 'của người dùng');
console.log(fs.readFileSync(path.join(S, 'Tập 1.vi.srt'), 'utf8').split('\n').slice(0, 8).join('\n'));
console.log('Tập 3 xuất:', execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_name:stream_tags=language', '-of', 'csv=p=0', path.join(S, 'Tập 3.phu-de.mkv')]).toString().trim().split('\n').join(' '));
await page.locator('.batch-list li', { hasText: 'Tập 10' }).getByRole('button', { name: 'Mở để xem lại' }).click(); await page.locator('.row').first().waitFor(); await page.waitForTimeout(1500); await shot('mo-lai'); log('mở lại:', await page.locator('.list-head input').getAttribute('title'));
await menu('Cả thư mục'); log('lỗi giao diện:', errs.length ? errs : 'không'); await app.close();
