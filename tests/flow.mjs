// Quy trình nhiều tập trên app thật: lấy phụ đề trong MKV, duyệt, nhận diện, duyệt, dịch, duyệt, xuất. Gemini giả lập; ffmpeg, MCP và giao diện thật.
// Dùng: npm run build && node tests/flow.mjs <thư mục có phim.mp4 và goc_lech.srt>
import { _electron } from 'playwright-core';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import fs from 'node:fs'; import path from 'node:path'; import { execFileSync } from 'node:child_process';
const D = path.resolve(process.argv[2]), S = path.join(D, 'Loạt Show'), P = path.join(D, 'Loạt dự án'), X = path.join(D, 'Loạt xuất'), U = path.join(D, 'user-flow');
for (const d of [S, P, X, U]) { fs.rmSync(d, { recursive: true, force: true }); fs.mkdirSync(d, { recursive: true }); }
const t = (s) => new Date(s * 1000).toISOString().slice(11, 23).replace('.', ','), mk = (n) => [[1, 'Hi there, Truffles.'], [4, '[pops]'], [6, `What is this thing number ${n}?`], [9, '(door creaks)'], [11, 'I have no idea at all.'], [14, '♪ La la la ♪']].map(([a, x], i) => `${i + 1}\n${t(a)} --> ${t(a + 2)}\n${x}\n`).join('\n');
const ep = (n) => path.join(S, `Show S01E0${n}.mkv`);
for (const n of [1, 2, 3]) { const f = path.join(U, 's.srt'); fs.writeFileSync(f, mk(n)); execFileSync('ffmpeg', ['-v', 'error', '-y', '-t', '20', '-i', path.join(D, 'phim.mp4'), '-i', f, '-map', '0', '-map', '1', '-c', 'copy', '-c:s', 'srt', '-metadata:s:s:0', 'language=eng', ep(n)]); }
fs.writeFileSync(path.join(S, 'Show S01E04.mkv'), 'hỏng');
const errs = [], must = (ok, m) => { console.log(ok ? 'OK  ' : 'FAIL', m); if (!ok) process.exitCode = 1; };
const app = await _electron.launch({ args: ['.', '--no-sandbox', '--lang=vi', `--user-data-dir=${U}`] }), page = await app.firstWindow();
page.on('pageerror', (e) => errs.push(e.message)); page.on('console', (m) => m.type() === 'error' && errs.push(m.text())); await page.setViewportSize({ width: 1440, height: 900 });
await app.evaluate(({ dialog, safeStorage }) => {
  dialog.showMessageBoxSync = () => 1; safeStorage.isEncryptionAvailable = () => true; safeStorage.encryptString = (s) => Buffer.from(s); safeStorage.decryptString = (b) => b.toString();
  globalThis.sent = [];
  globalThis.fetch = async (_u, init) => {
    const b = JSON.parse(init.body), text = b.contents[0].parts.at(-1).text, reply = (o) => Response.json({ candidates: [{ content: { parts: [{ text: JSON.stringify(o) }] } }] });
    await new Promise((r) => setTimeout(r, 250));
    if (b.generationConfig.responseSchema.type === 'OBJECT') { const l = [...text.matchAll(/^(\d+) \[\d\d:\d\d-\d\d:\d\d\] (.*)$/gm)]; globalThis.sent.push({ kind: 'scan', lines: l.map((m) => m[2]) }); return reply({ characters: [{ name: 'Bin', gender: 'nam', about: 'trò' }, { name: 'Lee', gender: 'nam', about: 'thầy' }], brief: 'Hài.', lines: l.map((m, i) => ({ i: +m[1], sure: true, from: i % 2 ? 'Lee' : 'Bin', to: i % 2 ? 'Bin' : 'Lee' })), pairs: [{ from: 'Bin', to: 'Lee', self: 'con', call: 'thầy' }] }); }
    if (text.includes('Bản nháp:\n')) return reply(JSON.parse(text.split('Bản nháp:\n')[1]).map((x) => ({ i: x.i, t: x.nhap })));
    const items = JSON.parse(text.split('Dữ liệu cần dịch:\n')[1]); globalThis.sent.push({ kind: 'dich', lines: items.map((x) => x.goc), who: items[0].who });
    return reply(items.map((x) => ({ i: x.i, t: `Câu tiếng Việt số ${x.i} nghe cũng được` })));
  };
});
const pick = (f) => app.evaluate(({ dialog }, p) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [p].flat() }); }, f), shot = (n) => page.screenshot({ path: path.join(D, `flow-${n}.png`) });
const btn = (n) => page.getByRole('button', { name: n, exact: true }), li = (k) => page.locator('.flow .batch-list li').nth(k), here = () => page.locator('.flow-steps .here').innerText(), rows = (k) => page.locator(`.row.${k} .x`).allInnerTexts(), rings = () => page.evaluate(() => window.__chuong ?? []);
const open = async () => { await btn('Mở').click(); await page.locator('[role=menuitem]').filter({ has: page.getByText('Nhiều tập', { exact: true }) }).click(); };
await page.waitForTimeout(900); await page.evaluate(() => { localStorage.setItem('engine', 'gemini'); return window.native.call('setKey', 'k'); }); await page.reload(); await page.waitForTimeout(900);

// ----- nạp và lấy phụ đề gốc
await open(); await pick([1, 2, 3].map(ep).concat(path.join(S, 'Show S01E04.mkv'))); await btn('Thêm video').click(); await li(3).waitFor(); must(await btn('Bắt đầu 4 tập').isDisabled(), 'chưa chọn nơi lưu thì chưa cho chạy');
await pick(P); await btn('Nơi lưu dự án').click(); await pick(X); await btn('Nơi lưu video xuất').click(); await page.waitForTimeout(200); await shot('cai-dat'); must(await page.getByRole('radio', { name: 'In lên hình' }).getAttribute('aria-checked') === 'true' && await page.getByRole('radio', { name: 'MKV' }).getAttribute('aria-checked') === 'true', 'mặc định in chữ lên hình, file MKV'); await page.getByRole('radio', { name: 'Bật tắt được' }).click(); await btn('Bắt đầu 4 tập').click();
await page.locator('.flow-ask').waitFor({ timeout: 60000 }); must((await here()) === 'Duyệt phụ đề gốc', 'lấy xong phụ đề thì dừng chờ duyệt'); must(/Lỗi/.test(await li(3).innerText()) && /từ phụ đề trong video/.test(await li(0).innerText()), 'lấy phụ đề trong MKV; tập hỏng báo lỗi, không chặn tập khác'); await shot('duyet-goc');
must(fs.readdirSync(P).filter((f) => f.endsWith('.phude')).length === 3, 'dự án nằm ở thư mục đã chọn'); must((await rings()).at(-1) === 'check', 'có chuông nhắc duyệt');
await li(0).getByRole('button', { name: 'Mở duyệt' }).click(); await page.locator('.row').first().waitFor(); await page.waitForTimeout(700); must((await rows('src')).length === 6 && /Tập 1\/4/.test(await page.locator('.flowbar').innerText()), 'mở tập để duyệt, có thanh báo đang ở tập nào');
// xóa hàng loạt
await page.locator('.list-head select').selectOption('sound'); must((await rows('src')).length === 2, 'lọc riêng dòng tiếng động'); await btn('Chọn nhiều câu').click(); await btn('Chọn cả 2 dòng đang lọc').click(); await shot('chon-nhieu'); await page.locator('.pickbar').getByRole('button', { name: 'Xóa' }).click(); await page.waitForTimeout(200); must((await rows('src')).length === 4, 'xóa hàng loạt dòng đang lọc');
await btn('Hoàn tác').last().click(); await page.waitForTimeout(150); await page.locator('.list-head select').selectOption('all'); must((await rows('src')).length === 6, 'hoàn tác được cả lượt xóa');
await page.locator('.row').nth(0).click(); await page.locator('.row').nth(2).click({ modifiers: ['Shift'] }); must((await page.locator('.row.picked').count()) === 3, 'Shift + bấm chọn cả đoạn'); await page.keyboard.press('Escape'); must((await page.locator('.pickbar').count()) === 0, 'Esc để thôi chọn');
await page.locator('.row').nth(5).click({ modifiers: ['Control'] }); await page.keyboard.press('Delete'); await page.waitForTimeout(150); must((await rows('src')).length === 5, 'Ctrl + bấm rồi Delete');
await page.locator('.row').first().click(); await page.locator('.editor.src textarea, .editor textarea').first().fill('Hi there, my Truffles.'); await page.waitForTimeout(150);
await btn('Duyệt xong, sang tập kế').click(); await page.waitForTimeout(1200); must(/Tập 2\/4/.test(await page.locator('.flowbar').innerText()) && JSON.parse(fs.readFileSync(path.join(P, 'Show S01E01.phude'))).src[0].text === 'Hi there, my Truffles.', 'duyệt xong thì tự lưu và mở tập kế');
await btn('Danh sách tập').click(); await btn('Xóa tiếng động ở mọi tập').click(); await page.waitForTimeout(500); must(JSON.parse(fs.readFileSync(path.join(P, 'Show S01E03.phude'))).src.length === 4, 'xóa tiếng động ở các tập còn lại');

// ----- nhận diện rồi dịch
await btn('Duyệt hết, làm tiếp').click(); await page.locator('.flow-ask', { hasText: 'Duyệt xưng hô' }).waitFor({ timeout: 90000 }); must((await rings()).filter((x) => x === 'check').length === 2, 'nhận diện xong thì kêu chuông nhắc xem xưng hô'); await shot('duyet-xung-ho');
let sent = await app.evaluate(() => globalThis.sent); must(sent.filter((x) => x.kind === 'scan').length === 3 && !sent.some((x) => x.lines.some((l) => /pops|creaks/.test(l))), 'mỗi tập một lượt nhận diện, không gửi tiếng động');
await btn('Mở bảng nhân vật').click(); await page.waitForTimeout(400); must(await page.locator('dialog[open]').count() === 1, 'mở được bảng nhân vật từ danh sách'); await page.locator('dialog[open] header').getByRole('button', { name: 'Đóng' }).click(); await open();
await btn('Duyệt hết, làm tiếp').click(); await page.locator('.flow-ask', { hasText: 'Duyệt bản dịch' }).waitFor({ timeout: 90000 }); sent = await app.evaluate(() => globalThis.sent); must(sent.filter((x) => x.kind === 'dich').length === 3 && /Bin nói với Lee/.test(sent.find((x) => x.kind === 'dich').who), 'dịch hết các tập, có người nói'); must([1, 2, 3].every((n) => JSON.parse(fs.readFileSync(path.join(P, `Show S01E0${n}.phude`))).dst.length >= 3), 'bản dịch nằm trong file dự án'); await shot('duyet-dich');
// ----- xuất
await li(1).getByRole('button', { name: 'Mở duyệt' }).click(); await page.waitForTimeout(1000); await btn('Danh sách tập').click(); await btn('Duyệt hết, làm tiếp').click(); await page.waitForFunction(() => /3\/4 tập đã xuất/.test(document.querySelector('.flow footer')?.textContent ?? ''), null, { timeout: 90000 }); await shot('xong');
const out = fs.readdirSync(X).sort(); must(out.join() === [1, 2, 3].map((n) => `Show S01E0${n}.phu-de.mkv`).join(), 'xuất đủ vào thư mục riêng: ' + out.join(', ')); must(/vie/.test(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'stream_tags=language', '-of', 'csv=p=0', path.join(X, out[0])]).toString()), 'video có phụ đề tiếng Việt'); must((await rings()).at(-1) === 'bad', 'xong mà có tập lỗi thì chuông kêu khác');

// ----- mở lại: làm tiếp từ dự án cũ, in lên hình, không dừng
await btn('Xóa danh sách').click(); await pick([ep(1)]); await btn('Thêm video').click(); await li(0).waitFor(); await page.getByRole('radio', { name: 'In lên hình' }).click(); fs.rmSync(path.join(X, out[0])); await page.getByLabel('Sau khi dịch, trước khi xuất video').uncheck(); await btn('Bắt đầu 1 tập').click();
await page.waitForFunction(() => /1\/1 tập đã xuất/.test(document.querySelector('.flow footer')?.textContent ?? ''), null, { timeout: 120000 }); must(fs.existsSync(path.join(X, 'Show S01E01.phu-de.mkv')) && !/subtitle/.test(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_type', '-of', 'csv=p=0', path.join(X, 'Show S01E01.phu-de.mkv')]).toString()) && (await app.evaluate(() => globalThis.sent.length)) === sent.length, 'dự án đã dịch thì xuất luôn, không gọi AI lại; in chữ lên hình'); must((await rings()).at(-1) === 'done', 'kêu chuông khi xong cả loạt'); execFileSync('ffmpeg', ['-v', 'error', '-y', '-ss', '1.5', '-i', path.join(X, 'Show S01E01.phu-de.mkv'), '-frames:v', '1', path.join(D, 'flow-hinh.png')]);

// ----- app AI bên ngoài tự đi hết các tập
await btn('Xóa danh sách').click(); for (const f of fs.readdirSync(P)) fs.rmSync(path.join(P, f)); await pick([ep(2), ep(3)]); await btn('Thêm video').click(); await li(1).waitFor(); await page.getByRole('radio', { name: 'App AI của bạn' }).click(); await page.getByLabel('Nhận diện người nói bằng Gemini trước khi dịch').uncheck(); await page.getByLabel('Sau khi lấy phụ đề gốc').uncheck(); await page.getByLabel('Sau khi dịch, trước khi xuất video').check(); await page.getByRole('radio', { name: 'Bật tắt được' }).click();
await btn('Bắt đầu 2 tập').click(); await page.locator('.flowbar', { hasText: 'App AI đang dịch' }).waitFor({ timeout: 60000 }); await page.waitForTimeout(800); await shot('app-ai'); await page.evaluate(() => window.native.call('agentOn', true));
const c = new Client({ name: 'antigravity', version: '1' }); await c.connect(new StdioClientTransport({ command: process.execPath, args: [path.resolve('dist-electron/phude-mcp.cjs')], env: { PHUDE_DATA: U } }));
const use = async (name, args = {}) => (await c.callTool({ name, arguments: args })).content[0].text; let r, n = 0, eps = 0;
for (r = await use('phude_start'); n++ < 30; ) {
  const job = /job (\w+),/.exec(r)?.[1];
  if (!job) { if (/EPISODE DONE/.test(r)) { eps++; r = await use('phude_start'); } if (/ALL EPISODES DONE/.test(r)) break; r = await use('phude_next'); continue; }
  const l = [...r.matchAll(/^\{"i".*$/gm)].map((m) => JSON.parse(m[0])); r = await use('phude_save', { job, lines: /Polishing/.test(r) ? [] : l.map((x) => ({ i: x.i, t: `Câu do app AI dịch số ${x.i}` })) });
}
must(eps === 1 && /ALL EPISODES DONE/.test(r), 'app AI dịch xong tập này thì được giao luôn tập kế, tới hết'); await page.locator('.flow-ask', { hasText: 'Duyệt bản dịch' }).waitFor({ timeout: 20000 }); must([2, 3].every((k) => JSON.parse(fs.readFileSync(path.join(P, `Show S01E0${k}.phude`))).dst.some((d) => /app AI dịch/.test(d.text))), 'bản dịch của từng tập đã lưu'); await c.close();
// chuông tắt được, danh sách còn sau khi mở lại
await page.locator('.flow header').getByRole('button', { name: 'Đóng' }).click(); await btn('Chuông báo').click(); must(await page.evaluate(() => localStorage.getItem('chime')) === '0', 'tắt được chuông'); await page.reload(); await page.waitForTimeout(900); const ask = page.locator('dialog.ask'); if (await ask.count()) await ask.getByRole('button').last().click(); await open(); must((await page.locator('.flow .batch-list li').count()) === 2 && (await here()) === 'Duyệt bản dịch', 'đóng mở lại app vẫn còn danh sách và đúng bước');
must(!errs.length, 'không có lỗi giao diện ' + errs.join(' ; ')); await app.close();
