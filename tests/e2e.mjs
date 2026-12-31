// Chạy thử toàn bộ luồng trên app thật. Dịch vụ dịch và giọng đọc được giả lập; ffmpeg là thật.
// Dùng: npm run build && node tests/e2e.mjs <thư mục có phim.mp4, goc_lech.srt, good.json, voice.mp3>
import { _electron } from 'playwright-core';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
const D = path.resolve(process.argv[2]);
const user = fs.mkdtempSync(path.join(os.tmpdir(), 'phude-e2e-'));
const app = await _electron.launch({ args: ['.', '--no-sandbox', '--lang=vi', `--user-data-dir=${user}`], env: { ...process.env } });
const errors = [];
const page = await app.firstWindow();
page.on('pageerror', (e) => errors.push('pageerror ' + e.message)); page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
await page.setViewportSize({ width: 1440, height: 860 });
const menu = async (n) => { await page.getByRole('button', { name: 'Mở', exact: true }).click(); await page.locator('[role=menuitem]').filter({ has: page.getByText(n, { exact: true }) }).click(); };
const step = async (n, f) => { const t = Date.now(); try { const r = await f(); console.log('OK  ', n, r ?? '', `${Date.now() - t}ms`); } catch (e) { console.log('FAIL', n, e.message); await shot('fail'); await app.close(); process.exit(1); } };
const shot = (n) => page.screenshot({ path: path.join(D, `shot-${n}.png`) });
const open = (f) => app.evaluate(({ dialog }, p) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [p] }); }, f);
const save = (f) => app.evaluate(({ dialog }, p) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: p }); }, f);
const eq = (a, b, m) => { if (a !== b) throw new Error(`${m}: ${a} != ${b}`); };
const tab = (n) => page.getByRole('tab', { name: n }).click();
const gotToast = (t) => page.locator('.toast', { hasText: t }).first().waitFor({ timeout: 60000 });

await app.evaluate(({ dialog }, voice) => {
  dialog.showMessageBoxSync = () => 1;
  const mp3 = process.getBuiltinModule('fs').readFileSync(voice);
  globalThis.fetch = async (url, init) => {
    if (String(url).includes('translate_tts')) { await new Promise((r) => setTimeout(r, 400)); return new Response(mp3); }
    await new Promise((r) => setTimeout(r, 1500));
    const q = init.body.get('q');
    return Response.json([q.split('\n').map((l, i, a) => ['Dịch: ' + l + (i < a.length - 1 ? '\n' : ''), l])]);
  };
}, path.join(D, 'voice.mp3'));

await step('mở video', async () => { await open(path.join(D, 'phim.mp4')); await menu('Video'); await page.waitForFunction(() => document.querySelector('video')?.readyState >= 2); });
await step('mở phụ đề gốc', async () => { await open(path.join(D, 'goc_lech.srt')); await menu('Phụ đề gốc'); await gotToast('Đã nạp 12 câu'); });
await step('tự căn lệch 3,2 giây', async () => { await tab('Căn giờ'); await page.getByRole('button', { name: 'Tìm độ lệch' }).click(); const t = await page.locator('.result').innerText(); await shot('timing'); if (!/-3\.[12]\d/.test(t)) throw new Error(t); await page.getByRole('button', { name: 'Áp dụng' }).click(); return t.replace(/\n+/g, ' | '); });
await step('dịch', async () => { await tab('Dịch'); await page.getByRole('button', { name: 'Dịch 12 câu' }).click(); await page.locator('.jobcard.run').waitFor(); await page.locator('.jobstrip').waitFor(); await shot('dang-dich'); await page.locator('.jobcard', { hasText: 'Đã dịch đủ 12 câu' }).waitFor(); await page.locator('.jobcard.ok').waitFor(); await shot('translate'); return page.locator('.list-head input').getAttribute('title'); });
await step('ngắt câu và hoàn tác', async () => {
  const n = () => page.locator('.list-head input').getAttribute('title');
  const before = await n();
  await page.locator('.row.dst').nth(3).click(); await page.locator('.editor.dst').getByRole('button', { name: 'Ngắt câu' }).first().click();
  const mid = await n(); if (mid === before) throw new Error('không ngắt');
  await page.keyboard.press('Control+z'); eq(await n(), before, 'hoàn tác');
});
await step('kéo ranh giới hai phần câu dịch', async () => {
  await page.locator('.row.dst').first().click(); await page.waitForTimeout(200);
  { const x = page.locator('.editor.dst .fold:not([open]) > summary'); while (await x.count()) { await x.first().click(); await page.waitForTimeout(60); } }
  const g = page.locator('.sb-grip').first(); await g.scrollIntoViewIfNeeded(); const b = await g.boundingBox();
  const v = () => page.locator('.editor.dst .time-input').nth(1).inputValue(); const a = await v();
  await page.mouse.move(b.x + 7, b.y + 15); await page.mouse.down(); await page.mouse.move(b.x + 47, b.y + 15, { steps: 5 }); await page.mouse.up();
  const c = await v(); if (a === c) throw new Error('không đổi'); eq(c, await page.locator('.editor.dst .time-input').nth(2).inputValue(), 'hai phần phải liền nhau');
  await shot('cue'); return `${a} -> ${c}`;
});
await step('kiểu chữ song ngữ', async () => { await tab('Kiểu chữ'); await page.getByRole('radio', { name: 'Song ngữ' }).click(); await page.getByRole('radio', { name: 'Chỉnh câu dịch' }).click(); await page.getByRole('button', { name: /Vàng viền đen/ }).click(); await page.waitForTimeout(300); await shot('style'); });
await step('kéo phụ đề trên video', async () => { await page.locator('.group.fold > summary', { hasText: 'Vị trí' }).click();
  const c = page.locator('.frame canvas'), b = await c.boundingBox(); const y = b.y + b.height * 0.9;
  await page.mouse.move(b.x + b.width / 2, y); await page.mouse.down(); await page.mouse.move(b.x + b.width / 2 + 60, y - 40, { steps: 4 }); await page.mouse.up();
  const t = await page.locator('.slider', { hasText: 'Dọc' }).locator('output').innerText(); if (t === '94%') throw new Error('không đổi vị trí'); await page.keyboard.press('Control+z'); return t;
});
await step('giọng đọc', async () => { await tab('Thuyết minh'); await page.locator('.side select').first().selectOption('google:vi'); await page.getByRole('button', { name: /Tạo giọng đọc/ }).click(); await page.waitForTimeout(900); await page.locator('.jobcard.run').waitFor(); await shot('dang-doc'); await gotToast('Đã đọc xong'); await shot('dub'); });
await step('phát thử', async () => {
  await page.locator('.row.dst').first().click(); await page.locator('.transport .play').click(); await page.waitForTimeout(1200);
  const r = await page.evaluate(() => ({ t: document.querySelector('video').currentTime, vol: document.querySelector('video').volume })); await page.locator('.transport .play').click();
  if (r.t < 3 || r.t > 4.4 || r.vol > 0.3) throw new Error(JSON.stringify(r)); return JSON.stringify(r);
});
await step('lưu dự án', async () => { await save(path.join(D, 'da.phude')); await page.keyboard.press('Control+s'); await gotToast('Đã lưu dự án'); });
const exp = async (name, prep) => { const out = path.join(D, name); fs.rmSync(out, { force: true }); await save(out); await page.locator('.top .primary').click(); await prep(page.locator('dialog.export')); await shot('export-' + name); await page.locator('dialog footer .primary').click(); await page.locator('dialog.export').waitFor({ state: 'detached', timeout: 300000 }); if (!fs.existsSync(out)) throw new Error('không có file'); return (fs.statSync(out).size / 1e6).toFixed(1) + ' MB'; };
await step('xuất in chữ + thuyết minh', () => exp('ra-burn.mp4', async () => {}));
await step('xuất in chữ, giữ tiếng', () => exp('ra-burn-only.mp4', async (d) => { await d.getByText('Kèm thuyết minh').click(); }));
await step('xuất phụ đề bật tắt', () => exp('ra-soft.mkv', async (d) => { await d.getByRole('radio', { name: 'Bật tắt được' }).click(); await d.getByRole('radio', { name: 'MKV' }).click(); await d.getByText('Kèm thuyết minh').click(); }));
await step('mở lại dự án', async () => { await open(path.join(D, 'da.phude')); await page.keyboard.press('Control+o'); await page.waitForTimeout(2500); await tab('Thuyết minh'); await page.getByRole('button', { name: 'Đã có đủ giọng đọc' }).waitFor({ timeout: 5000 }); });
const many = (...f) => app.evaluate(({ dialog }, p) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: p }); }, f.map((x) => path.join(D, x)));
const truth = JSON.parse(fs.readFileSync(path.join(D, 'good.json')));
const secs = (t) => t.split(/[:,]/).reduce((a, x, i) => (i < 3 ? a * 60 + +x : a + +x / 1000), 0);
const partStart = async () => secs(await page.locator('.part').nth(1).locator('.time-input').inputValue());
const near = (a, b, m) => { if (Math.abs(a - b) > 0.35) throw new Error(`${m}: ${a} so với ${b}`); return `${a} giây (đúng: ${b})`; };
await step('mở 2 file phụ đề cho một video', async () => {
  await many('phim cd2.srt', 'phim cd1.srt'); await menu('Phụ đề gốc'); await page.locator('.ask').getByRole('button', { name: 'Thay' }).click();
  await page.locator('.part').nth(1).waitFor(); await shot('parts'); return near(await partStart(), truth[6][0] / 1000, 'phần 2');
});
await step('dời phần 2 rồi tự dò lại', async () => {
  const i = page.locator('.part').nth(1); const v = await i.locator('.time-input').inputValue(); await i.locator('.time-input').fill(v.replace(/:(\d\d),/, (_, s) => `:${String(+s + 4).padStart(2, '0')},`)); await page.keyboard.press('Enter');
  await i.getByRole('button', { name: 'Tự dò lại' }).click(); await page.waitForTimeout(400); return near(await partStart(), truth[6][0] / 1000, 'dò lại');
});
await step('nối thêm từng file', async () => {
  await open(path.join(D, 'phim cd1.srt')); await menu('Phụ đề gốc'); await page.locator('.ask').getByRole('button', { name: 'Thay' }).click(); await page.waitForTimeout(400);
  await open(path.join(D, 'phim cd2.srt')); await menu('Phụ đề gốc'); await page.locator('.ask').getByRole('button', { name: 'Nối tiếp' }).click(); await page.waitForTimeout(600);
  return near(await partStart(), truth[6][0] / 1000, 'phần 2');
});
await step('bản dịch 2 file, thiếu một câu', async () => {
  await many('dich cd1.srt', 'dich cd2.srt'); await menu('Bản dịch'); await page.locator('.ask').getByRole('button', { name: 'Thay' }).click(); await page.waitForTimeout(600);
  const rows = await page.locator('.row').evaluateAll((l) => l.map((r) => [r.className.includes('dst'), r.querySelector('.x').textContent]));
  const k = rows.findIndex((r) => r[1] === truth[8][2]); const next = rows[k + 1];
  if (!next?.[0] || !next[1].includes(truth[8][2].slice(0, 12))) throw new Error(JSON.stringify(rows)); return page.locator('.list-head input').getAttribute('title');
});
console.log('lỗi trong giao diện:', errors.length ? errors : 'không');
await app.close();
