// Thử tua, toàn màn hình, phóng to, bộ lọc, menu và trau chuốt bù trên app thật (Gemini giả lập).
// Dùng: npm run build && node tests/ui.mjs <thư mục có phim.mp4 và goc_lech.srt>
import { _electron } from 'playwright-core';
import fs from 'node:fs'; import path from 'node:path';
const D = path.resolve(process.argv[2]), U = path.join(D, 'user-ui'); fs.rmSync(U, { recursive: true, force: true });
const app = await _electron.launch({ args: ['.', '--no-sandbox', '--lang=vi', `--user-data-dir=${U}`] });
const page = await app.firstWindow(), errs = []; page.on('pageerror', (e) => errs.push(e.message)); page.on('console', (m) => m.type() === 'error' && errs.push(m.text()));
await page.setViewportSize({ width: 1440, height: 860 });
await app.evaluate(({ dialog, safeStorage }) => {
  dialog.showMessageBoxSync = () => 1; safeStorage.isEncryptionAvailable = () => true; safeStorage.encryptString = (s) => Buffer.from(s); safeStorage.decryptString = (b) => b.toString();
  globalThis.sent = []; globalThis.partial = true;
  globalThis.fetch = async (_u, init) => {
    const text = JSON.parse(init.body).contents[0].parts.at(-1).text, reply = (o) => Response.json({ candidates: [{ content: { parts: [{ text: JSON.stringify(o) }] } }] });
    await new Promise((r) => setTimeout(r, 300));
    if (globalThis.slow && text.includes('Bản nháp:\n')) await new Promise((r) => setTimeout(r, 2500));
    if (text.includes('Bản nháp:\n')) { const it = JSON.parse(text.split('Bản nháp:\n')[1]), todo = it.filter((x) => !x.xong); globalThis.sent.push({ polish: todo.length, all: it.length }); return reply(todo.filter((x, k) => !globalThis.partial || k % 2).map((x) => ({ i: x.i, t: 'Bản đã trau chuốt nè.' }))); }
    const it = JSON.parse(text.split('Dữ liệu cần dịch:\n')[1]); globalThis.sent.push({ draft: it.length }); return reply(it.map((x) => ({ i: x.i, t: 'Đây là bản nháp thôi.' })));
  };
});
const must = (ok, m) => { console.log(ok ? 'OK  ' : 'FAIL', m); if (!ok) process.exitCode = 1; }, shot = (n) => page.screenshot({ path: path.join(D, `ui-${n}.png`) });
const pick = (f) => app.evaluate(({ dialog }, p) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [p] }); }, f);
const menu = async (n) => { await page.getByRole('button', { name: 'Mở', exact: true }).click(); await page.locator('[role=menuitem]').filter({ has: page.getByText(n, { exact: true }) }).click(); };
const tab = (n) => page.getByRole('tab', { name: n }).click(), now = () => page.evaluate(() => document.querySelector('video').currentTime), paused = () => page.evaluate(() => document.querySelector('video').paused);
await page.waitForTimeout(800); await page.evaluate(() => window.native.call('setKey', 'k')); await shot('trong');
await page.getByRole('button', { name: 'Mở', exact: true }).click(); await shot('menu'); await page.keyboard.press('ArrowDown'); must(await page.evaluate(() => document.activeElement.textContent.startsWith('Phụ đề gốc')), 'menu đi bằng phím mũi tên'); await page.keyboard.press('Escape'); must(await page.locator('[role=menu]').count() === 0, 'Esc đóng menu');
await pick(path.join(D, 'phim.mp4')); await menu('Video'); await page.waitForFunction(() => document.querySelector('video')?.readyState >= 2); await pick(path.join(D, 'goc_lech.srt')); await menu('Phụ đề gốc'); await page.locator('.row').first().waitFor();
// tua
const dur = await page.evaluate(() => document.querySelector('video').duration), bar = page.locator('.seek'); let b = await bar.boundingBox();
await page.mouse.click(b.x + b.width / 2, b.y + 10); await page.waitForTimeout(300); must(Math.abs(await now() - dur / 2) < 0.4, 'bấm giữa thanh tua là tới giữa phim');
await page.mouse.move(b.x + b.width * 0.5, b.y + 10); await page.mouse.down(); await page.mouse.move(b.x + b.width * 0.25, b.y + 10, { steps: 6 }); must(await page.locator('.seek-tip').isVisible(), 'đang kéo có hiện giờ và câu thoại'); await shot('tua'); await page.mouse.up(); await page.waitForTimeout(300); must(Math.abs(await now() - dur / 4) < 0.4, 'kéo thanh tua');
let t = await now(); await page.getByRole('button', { name: 'Tới 5 giây' }).click(); await page.waitForTimeout(200); must(Math.abs(await now() - t - 5) < 0.2, 'nút tới 5 giây'); await page.getByRole('button', { name: 'Lùi 5 giây' }).click(); await page.waitForTimeout(200); must(Math.abs(await now() - t) < 0.2, 'nút lùi 5 giây');
await bar.focus(); await page.keyboard.press('ArrowRight'); await page.waitForTimeout(200); must(Math.abs(await now() - t - 1) < 0.2, 'mũi tên tua 1 giây');
await page.getByRole('button', { name: 'Tắt tiếng' }).click(); must(await page.evaluate(() => document.querySelector('video').volume) === 0, 'tắt tiếng'); await page.getByRole('button', { name: 'Bật tiếng' }).click(); must(await page.evaluate(() => document.querySelector('video').volume) === 1, 'bật lại đúng mức cũ');
// phóng to
const w0 = (await page.locator('.frame').boundingBox()).width; await page.getByRole('button', { name: 'Phóng to khung video' }).click(); await page.waitForTimeout(400); must((await page.locator('.frame').boundingBox()).width > w0 && !(await page.locator('.list').isVisible()), 'phóng to khung: ẩn hai bên, video lớn hơn'); await shot('rap'); await page.keyboard.press('Escape'); await page.waitForTimeout(300); must(await page.locator('.list').isVisible(), 'Esc hiện lại hai bên');
await page.locator('.row.src').first().click(); await page.waitForTimeout(300);
await page.locator('.frame canvas').dblclick({ position: { x: 60, y: 60 } }); await page.waitForTimeout(900); must(await page.evaluate(() => document.fullscreenElement?.className.includes('player')), 'bấm đúp là toàn màn hình'); must(await paused(), 'bấm đúp không làm đổi trạng thái phát');
const f = await page.locator('.frame').boundingBox(), win = await page.evaluate(() => [innerWidth, innerHeight]); must(Math.abs(f.width - win[0]) < 3 || Math.abs(f.height - win[1]) < 3, `video lấp đầy màn hình (${Math.round(f.width)}x${Math.round(f.height)} trong ${win})`); await shot('toan');
await page.keyboard.press('Space'); await page.waitForTimeout(3100); must(await page.locator('.player.idle').count() === 1, 'đang phát, để yên chuột thì ẩn thanh điều khiển'); await shot('toan-an'); await page.mouse.move(300, 300); await page.waitForTimeout(300); must(await page.locator('.player.idle').count() === 0, 'động chuột là hiện lại'); await page.keyboard.press('Space');
await page.keyboard.press('f'); await page.waitForTimeout(700); must(await page.evaluate(() => !document.fullscreenElement), 'phím F thoát toàn màn hình'); must(Math.abs((await page.locator('.frame').boundingBox()).width - w0) < 3, 'về đúng cỡ cũ');
// trau chuốt bù
await tab('Dịch'); await page.getByRole('radio', { name: 'Gemini AI' }).click(); await page.getByRole('button', { name: 'Dịch 12 câu' }).click(); await page.locator('.jobcard.bad, .jobcard.ok').waitFor({ timeout: 60000 }); let s = await app.evaluate(() => globalThis.sent); console.log(JSON.stringify(s));
must(s.length === 3 && s[2].polish < s[1].polish, 'tự làm bù một lần, chỉ gửi câu còn nợ'); const btn = page.getByRole('button', { name: /Trau chuốt \d+ câu còn nợ/ }); must(await btn.isVisible(), 'còn sót thì hiện nút riêng'); await shot('no');
await page.getByLabel('Lọc câu').selectOption('rough'); await page.waitForTimeout(200); await shot('loc'); must((await page.locator('.row.dst .x').allInnerTexts()).every((x) => x.includes('nháp')), 'lọc đúng câu chưa trau chuốt');
await page.locator('.row.dst').first().click(); await page.locator('.editor.dst textarea').first().fill('Câu tôi tự sửa'); await tab('Dịch'); const left = +/\d+/.exec(await btn.innerText().catch(() => '0'))[0]; await app.evaluate(() => { globalThis.partial = false; });
await btn.click(); await page.locator('.jobcard.ok', { hasText: 'trau chuốt xong' }).waitFor({ timeout: 30000 }); s = await app.evaluate(() => globalThis.sent); must(s.at(-1).polish === left && s.length === 4, `bấm nút: một lượt, đúng ${left} câu`); must(await btn.count() === 0, 'xong thì nút biến mất');
await page.waitForTimeout(300); const all = await page.locator('.row.dst .x').allInnerTexts(); must(!all.some((x) => x.includes('nháp')) && all.includes('Câu tôi tự sửa'), 'không còn bản nháp, câu tự sửa còn nguyên'); await shot('xong');
await page.keyboard.press('Control+z'); await page.waitForTimeout(200); must((await page.locator('.row.dst .x').allInnerTexts()).some((x) => x.includes('nháp')), 'hoàn tác được');
// bản nháp hiện trước khi trau chuốt xong; sửa trong lúc chờ thì không bị ghi đè
await app.evaluate(() => { globalThis.slow = true; }); await page.getByLabel('Lọc câu').selectOption('all').catch(() => {}); await tab('Dịch'); await page.getByRole('button', { name: 'Dịch 12 câu' }).click(); await page.locator('dialog.ask').getByRole('button', { name: 'Thay cả câu đã sửa' }).click();
await page.waitForFunction(() => [...document.querySelectorAll('.row.dst .x')].filter((x) => x.textContent.includes('nháp')).length > 5, null, { timeout: 2300 }); must(true, 'bản nháp hiện ra ngay, không chờ trau chuốt'); await shot('hien-dan');
await page.locator('.row.dst').nth(1).click(); await page.locator('.editor.dst textarea').first().fill('Sửa giữa chừng'); await tab('Dịch'); await page.locator('.jobcard.ok').waitFor({ timeout: 30000 }); await page.waitForTimeout(200);
{ const x = await page.locator('.row.dst .x').allInnerTexts(); must(x[1] === 'Sửa giữa chừng', 'câu sửa trong lúc AI đang làm được giữ nguyên'); must(!x.some((y) => y.includes('nháp')), 'các câu khác đã được trau chuốt'); }
for (const n of ['Căn giờ', 'Kiểu chữ', 'Thuyết minh']) { await tab(n); await page.waitForTimeout(150); await shot(n.replace(' ', '')); }
await page.getByRole('button', { name: 'Phím tắt và cách kéo' }).click(); await shot('phim-tat'); await page.locator('dialog.ask').getByRole('button', { name: 'Đóng' }).click();
await page.setViewportSize({ width: 1100, height: 680 }); await tab('Dịch'); await page.waitForTimeout(300); await shot('nho'); must(await page.evaluate(() => { const t = document.querySelector('.transport'); return t.scrollWidth <= t.clientWidth + 1; }), 'cửa sổ nhỏ: thanh điều khiển không tràn');
must(await page.evaluate(() => { const n = document.querySelector('.side nav'); return n.scrollWidth <= n.clientWidth + 1; }), 'cửa sổ nhỏ: các thẻ không bị cắt'); must(!errs.length, 'không có lỗi giao diện ' + errs.join(' ; ')); await app.close();
