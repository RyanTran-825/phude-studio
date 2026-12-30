// Thử bảng nhân vật trên app thật: Gemini giả lập, ffmpeg và giao diện thật.
// Dùng: npm run build && node tests/cast.mjs <thư mục có phim.mp4 và goc_lech.srt>
import { _electron } from 'playwright-core';
import fs from 'node:fs'; import path from 'node:path'; import { execFileSync } from 'node:child_process';
const D = path.resolve(process.argv[2]), S = path.join(D, 'My Show', 'Season 1'), U = path.join(D, 'user-cast');
for (const d of [path.dirname(S), U]) fs.rmSync(d, { recursive: true, force: true }); fs.mkdirSync(S, { recursive: true });
for (const n of [1, 2]) { fs.copyFileSync(path.join(D, 'phim.mp4'), path.join(S, `My Show S01E0${n}.mp4`)); fs.copyFileSync(path.join(D, 'goc_lech.srt'), path.join(S, `My Show S01E0${n}.srt`)); }
const app = await _electron.launch({ args: ['.', '--no-sandbox', `--user-data-dir=${U}`] });
const page = await app.firstWindow(), errs = []; page.on('pageerror', (e) => errs.push(e.message)); page.on('console', (m) => m.type() === 'error' && errs.push(m.text())); await page.setViewportSize({ width: 1440, height: 860 });
await app.evaluate(({ dialog, safeStorage }) => {
  dialog.showMessageBoxSync = () => 1; safeStorage.isEncryptionAvailable = () => true; safeStorage.encryptString = (s) => Buffer.from(s); safeStorage.decryptString = (b) => b.toString();
  globalThis.sent = []; let scans = 0;
  globalThis.fetch = async (_u, init) => {
    const b = JSON.parse(init.body), parts = b.contents[0].parts, text = parts.at(-1).text, reply = (o) => Response.json({ candidates: [{ content: { parts: [{ text: JSON.stringify(o) }] } }] });
    await new Promise((r) => setTimeout(r, 400));
    if (b.generationConfig.responseSchema.type === 'OBJECT') {
      const n = [...text.matchAll(/^(\d+) \[(\d\d:\d\d)/gm)].map((m) => +m[1]);
      globalThis.sent.push({ kind: 'scan', media: parts.filter((p) => p.inlineData).map((p) => [p.inlineData.mimeType, p.inlineData.data.length]), video: scans ? '' : parts[0].inlineData?.data, text });
      return reply(scans++ ? { characters: [{ name: 'Bà Tư', gender: 'nữ', about: 'hàng xóm' }], lines: n.map((i) => ({ i, from: i % 2 ? 'Bà Tư' : 'Bin', to: i % 2 ? 'Bin' : 'Bà Tư' })), pairs: [{ from: 'Bin', to: 'Bà Tư', self: 'cháu', call: 'bà' }] }
        : { characters: [{ name: 'Bin', gender: 'nam', about: 'học trò, 10 tuổi', at: '00:10', box: [200, 300, 800, 700] }, { name: 'Master Lee', vi: 'Thầy Lý', gender: 'nam', about: 'thầy dạy', at: '00:20', box: [100, 100, 500, 500] }],
          lines: n.map((i) => (i === 11 ? { i, from: '?', to: '?' } : { i, from: i % 2 ? 'Master Lee' : 'Bin', to: i % 2 ? 'Bin' : 'Master Lee' })), pairs: [{ from: 'Bin', to: 'Master Lee', self: 'tao', call: 'mày' }] });
    }
    const items = JSON.parse(text.split('Dữ liệu cần dịch:\n')[1]);
    globalThis.sent.push({ kind: 'dich', n: items.length, first: items[0], text });
    return reply(items.map((x) => ({ i: x.i, t: `${x.say ?? 'không rõ'} | ${x.t}` })));
  };
});
const log = (...a) => console.log(...a), shot = (n) => page.screenshot({ path: path.join(D, `cast-${n}.png`) }), sent = () => app.evaluate(() => globalThis.sent);
const must = (ok, m) => { console.log(ok ? 'OK  ' : 'FAIL', m); if (!ok) process.exitCode = 1; };
const pick = (f) => app.evaluate(({ dialog }, p) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [p] }); }, f);
const tab = (n) => page.getByRole('tab', { name: n }).click(), rows = async () => (await page.locator('.row.dst .x').allInnerTexts());
const done = async (job) => { await page.waitForTimeout(300); await page.locator('.jobcard.ok, .jobcard.bad').first().waitFor({ timeout: 120000 }); return page.locator('.jobcard').last().innerText(); };
await page.waitForTimeout(800); await page.evaluate(() => window.native.call('setKey', 'k'));
await pick(path.join(S, 'My Show S01E01.mp4')); await page.getByRole('button', { name: 'Mở video' }).first().click(); await page.waitForTimeout(2500);
await pick(path.join(S, 'My Show S01E01.srt')); await page.getByRole('button', { name: 'Phụ đề gốc', exact: true }).click(); await page.locator('.row').first().waitFor();
await tab('Dịch'); await page.getByRole('radio', { name: 'Gemini AI' }).click(); await page.locator('.castbox select').selectOption('+'); await page.waitForTimeout(300);
must((await page.locator('.castbox select option:checked').innerText()) === 'My Show', 'bảng mới tự lấy tên phim');
await page.getByRole('button', { name: 'Dịch 12 câu' }).click(); log(await done()); await page.waitForTimeout(800);
let s = await sent(); const scan = s.find((x) => x.kind === 'scan'), tr = s.find((x) => x.kind === 'dich');
fs.writeFileSync(path.join(D, 'gui.mp4'), Buffer.from(scan.video, 'base64'));
log('video gửi đi:', execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_name,width,height,r_frame_rate:format=duration,size', '-of', 'csv=p=0', path.join(D, 'gui.mp4')]).toString().trim().replace(/\n/g, ' / '));
must(tr.first.say === 'xưng "tao", gọi người nghe là "mày"' && tr.first.who === 'Bin nói với Master Lee', 'câu gửi dịch có người nói và xưng hô'); must(tr.text.includes('bản dịch gọi là "Thầy Lý"'), 'bảng đi kèm yêu cầu dịch');
must((await rows()).every((t) => t.length > 3) && (await page.locator('.row.src .by').count()) === (await page.locator('.row.src').count()), 'danh sách hiện tên người nói'); await shot('tab');
await page.locator('.row.src').first().click(); await page.locator('.speaker').waitFor(); await shot('cau');
await page.locator('.speaker input').nth(0).fill('con'); await page.locator('.speaker input').nth(1).fill('thầy'); await page.waitForTimeout(200); must(await page.locator('.speaker input').nth(2).inputValue() === 'tao', 'sửa chiều này không đụng chiều đáp'); await page.getByRole('button', { name: 'Điền chiều đáp: xưng thầy gọi con' }).click(); await page.waitForTimeout(300); await shot('dap');
const btn = page.locator('.speaker').getByRole('button', { name: /Dịch lại \d+ câu/ }); log(await btn.innerText()); must(/11 câu/.test(await btn.innerText()), 'sửa ở một câu, cả hai chiều được tính là cũ (11 câu)');
await page.locator('.row.dst').nth(2).click(); await page.locator('.editor.dst textarea').first().fill('Câu tôi tự sửa'); await page.waitForTimeout(200);
await page.getByRole('button', { name: 'Nhân vật', exact: true }).click(); await page.waitForTimeout(400); await shot('bang');
await page.locator('.cast footer').getByRole('button', { name: /Dịch lại 10 câu/ }).click(); await tab('Dịch'); await page.waitForTimeout(1500); await done(); await page.waitForTimeout(500);
const after = await rows(); must(after.some((t) => t.includes('xưng "con", gọi người nghe là "thầy"')) && !after.some((t) => t.includes('tao')) && after.some((t) => t.includes('xưng "thầy", gọi người nghe là "con"')), 'dịch lại đúng xưng hô mới, cả chiều đáp'); must(after.includes('Câu tôi tự sửa'), 'câu tự sửa không bị ghi đè');
must((await sent()).filter((x) => x.kind === 'scan').length === 1, 'dịch lại không nhận diện lại (đỡ tốn)');
await page.getByRole('button', { name: 'Nhân vật', exact: true }).click(); await page.locator('.who', { hasText: 'Bin' }).click(); await page.waitForTimeout(300); must(await page.locator('.portrait img').count() === 1, 'ảnh nhân vật tự cắt từ phim'); await shot('nguoi');
await page.getByRole('button', { name: 'Lấy từ video' }).click(); await page.locator('.crop-box img').waitFor(); const b = await page.locator('.crop-box').boundingBox(); await page.mouse.move(b.x + 100, b.y + 60); await page.mouse.down(); await page.mouse.move(b.x + 260, b.y + 200, { steps: 5 }); await page.mouse.up(); await shot('cat'); await page.getByRole('button', { name: 'Dùng vùng này' }).click(); await page.locator('.portrait').waitFor();
await page.getByRole('button', { name: 'Đúng hết' }).click(); await page.waitForTimeout(700); await page.locator('.cast').getByRole('button', { name: 'Đóng' }).click();
const file = path.join(U, 'series', fs.readdirSync(path.join(U, 'series'))[0]), saved = JSON.parse(fs.readFileSync(file)); must(saved.chars.length === 2 && saved.rels.find((r) => r.self === 'con'), `bảng đã lưu ra đĩa (${(fs.statSync(file).size / 1024).toFixed(0)} KB)`);
// tập 2 qua chế độ cả thư mục
await pick(S); await page.getByRole('button', { name: 'Cả thư mục' }).click(); await page.getByRole('button', { name: 'Chọn thư mục' }).click(); await page.locator('.batch-list li').first().waitFor(); await page.locator('.batch-list li', { hasText: 'E01' }).locator('input').uncheck(); await shot('thu-muc');
await page.getByRole('button', { name: 'Bắt đầu 1 video' }).click(); await page.locator('.batch footer', { hasText: 'Xong' }).waitFor({ timeout: 120000 }); log((await page.locator('.batch-list li').last().innerText()).replace(/\n+/g, ' | '));
s = await sent(); const scan2 = s.filter((x) => x.kind === 'scan').at(-1); log('gửi kèm ở tập 2:', scan2.media.map((m) => `${m[0]} ${(m[1] / 1365).toFixed(0)}KB`).join(', '));
must(scan2.media.length === 3 && scan2.text.includes('xưng "con"'), 'tập 2 dùng lại bảng và ảnh của tập 1'); await page.waitForTimeout(700);
const s2 = JSON.parse(fs.readFileSync(file)); must(fs.readdirSync(path.join(U, 'series')).filter((f) => f.endsWith('.json')).length === 1 && s2.chars.some((c) => c.name === 'Bà Tư' && c.auto), 'nhân vật mới ở tập 2 được thêm vào cùng bảng');
must(fs.readFileSync(path.join(S, 'My Show S01E02.vi.srt'), 'utf8').includes('cháu'), 'tập 2 dịch theo cặp mới'); must(!errs.length, 'không có lỗi giao diện ' + errs.join(' ; ')); await app.close();
