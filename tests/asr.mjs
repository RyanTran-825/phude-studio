// Thử "Tạo phụ đề từ âm thanh" trên app thật, có tải mô hình thật (2,2 GB).
// Dùng: npm run build && node tests/asr.mjs <thư mục có phim.mp4 và good.json>
import { _electron } from 'playwright-core';
import fs from 'node:fs'; import path from 'node:path';
const D = path.resolve(process.argv[2]), user = path.join(D, 'user-asr');
const app = await _electron.launch({ args: ['.', '--no-sandbox', '--lang=vi', `--user-data-dir=${user}`], env: { ...process.env, NODE_USE_ENV_PROXY: '1' } });
const page = await app.firstWindow(); const errs = []; page.on('pageerror', (e) => errs.push(e.message));
await page.setViewportSize({ width: 1440, height: 860 });
const menu = async (n) => { await page.getByRole('button', { name: 'Mở', exact: true }).click(); await page.locator('[role=menuitem]').filter({ has: page.getByText(n, { exact: true }) }).click(); };
await app.evaluate(({ dialog }) => { dialog.showMessageBoxSync = () => 1; });
const shot = (n) => page.screenshot({ path: path.join(D, `asr-${n}.png`) });
const log = (...a) => console.log(new Date().toISOString().slice(14, 19), ...a);
const video = async (f) => { await app.evaluate(({ dialog }, p) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [p] }); }, path.join(D, f)); await menu('Video'); await page.waitForFunction((n) => document.querySelector('.name').textContent.includes(n), f.replace(/\.\w+$/, '')); await page.waitForTimeout(1500); };
await video('phim.mp4'); await page.getByRole('button', { name: 'Chưa có phụ đề, tạo từ âm thanh' }).click(); await shot('truoc');
const btn = page.locator('.side .primary').first(); log(await btn.innerText());
if (/Tải/.test(await btn.innerText())) {
  await btn.click(); await page.locator('.jobcard.run', { hasText: 'Đang tải mô hình' }).waitFor({ timeout: 60000 }); await page.waitForTimeout(3000); await shot('tai');
  log(await page.locator('.jobcard').innerText()); await page.locator('.jobcard').getByRole('button', { name: 'Dừng' }).click(); await page.locator('.jobcard.bad').waitFor(); log('đã dừng, tải tiếp');
}
await page.locator('.side .primary').first().click();
let seen = ''; const poll = setInterval(async () => { const t = (await page.locator('.jobcard').innerText().catch(() => '')).split('\n')[0]; if (t.split(',')[0].slice(0, 12) !== seen) { seen = t.split(',')[0].slice(0, 12); log(' ', t); } }, 200);
await page.locator('.jobcard.ok, .jobcard.bad').waitFor({ timeout: 1700000 }); clearInterval(poll); log(await page.locator('.jobcard').innerText()); await shot('xong');
const got = await page.locator('.row.src .x').allInnerTexts(), truth = JSON.parse(fs.readFileSync(path.join(D, 'good.json'))).map((x) => x[2]);
const n = (s) => s.toLowerCase().replace(/[^a-z' ]/g, ' ').split(/\s+/).filter(Boolean).join(' ');
log('khớp nguyên văn:', n(got.join(' ')) === n(truth.join(' ')), got.length, 'câu');
if (fs.existsSync(path.join(D, 'on.mp4'))) { await video('on.mp4'); await page.locator('.side .primary').first().click(); await page.locator('.ask').getByRole('button', { name: 'Nghe và thay' }).click(); await page.waitForTimeout(500); await page.locator('.jobcard.ok, .jobcard.bad').waitFor({ timeout: 900000 }); log(await page.locator('.jobcard').innerText()); await page.locator('.row .flag').first().click(); await page.waitForTimeout(500); await shot('on'); }
log('lỗi giao diện:', errs.length ? errs : 'không'); await app.close();
