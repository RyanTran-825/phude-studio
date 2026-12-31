// Xuất thử nhiều loại video khó: 10 bit, quay dọc, fps biến thiên, không tiếng, điểm ảnh không vuông, codec trình phát không đọc được.
import { _electron } from 'playwright-core';
import fs from 'node:fs'; import path from 'node:path'; import os from 'node:os';
const D = path.resolve(process.argv[2]);
const app = await _electron.launch({ args: ['.', '--no-sandbox', '--lang=vi', `--user-data-dir=${fs.mkdtempSync(path.join(os.tmpdir(), 'phude-f-'))}`] });
const page = await app.firstWindow();
const menu = async (n) => { await page.getByRole('button', { name: 'Mở', exact: true }).click(); await page.locator('[role=menuitem]').filter({ has: page.getByText(n, { exact: true }) }).click(); };
await app.evaluate(({ dialog }) => { dialog.showMessageBoxSync = () => 1; });
const open = (f) => app.evaluate(({ dialog }, p) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [p] }); }, f);
let first = true;
for (const f of fs.readdirSync(D).filter((x) => x.startsWith('in-'))) {
  await open(path.join(D, f)); await menu('Video');
  await page.waitForFunction((n) => document.querySelector('.name')?.textContent.includes(n) && document.querySelector('video')?.readyState >= 2 && document.querySelector('video').videoWidth > 0, f.replace(/\.\w+$/, ''), { timeout: 60000 });
  if (first) { await open(path.join(D, 'short.srt')); await menu('Phụ đề gốc'); await page.locator('.toast', { hasText: 'Đã nạp' }).waitFor(); first = false; }
  await page.locator('.row').first().click(); await page.waitForTimeout(500);
  await page.locator('.stage').screenshot({ path: path.join(D, `xem-${f}.png`) });
  const out = path.join(D, 'out-' + f.replace(/\.\w+$/, '') + (/mkv$/.test(f) ? '.mkv' : '.mp4'));
  await app.evaluate(({ dialog }, p) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: p }); }, out);
  await page.locator('.top .primary').click(); await page.locator('dialog footer .primary').click();
  await Promise.race([page.locator('dialog.export').waitFor({ state: 'detached', timeout: 120000 }), page.locator('.toast.error').waitFor({ timeout: 120000 })]);
  const err = await page.locator('.toast.error').allInnerTexts();
  console.log(f, err.length ? 'LỖI ' + err.join() : 'xong', await page.evaluate(() => document.querySelector('video').src.includes('proxy') ? '(xem trước qua bản tạm)' : ''));
  if (err.length) break;
}
await app.close();
