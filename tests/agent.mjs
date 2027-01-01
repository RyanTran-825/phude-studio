// App AI bên ngoài trên app thật: nối vào file cài đặt của từng app, rồi một client MCP chính thức dịch hết phụ đề qua cầu nối.
// Dùng: npm run build && node tests/agent.mjs <thư mục có phim.mp4 và goc_lech.srt>
import { _electron } from 'playwright-core';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs'; import path from 'node:path';
const D = path.resolve(process.argv[2]), U = path.join(D, 'user-agent'), H = path.join(D, 'nha'), S = path.join(D, 'Ed Show');
for (const d of [U, H, S]) fs.rmSync(d, { recursive: true, force: true });
for (const d of ['.gemini/config', '.codex', '.cursor', 'AppData/Roaming/Claude']) fs.mkdirSync(path.join(H, d), { recursive: true }); fs.mkdirSync(S);
fs.copyFileSync(path.join(D, 'phim.mp4'), path.join(S, 'Ed Show S01E01.mp4')); const srt = path.join(D, 'goc_lech.srt');
fs.writeFileSync(path.join(H, '.gemini/config/mcp_config.json'), ''); // đúng như máy vừa cài Antigravity
const CODEX = '# giữ dòng này\nmodel = "gpt-x"\n\n[mcp_servers.khac]\ncommand = "abc"\n\n[projects."C:\\\\a"]\ntrust_level = "trusted"\n'; fs.writeFileSync(path.join(H, '.codex/config.toml'), CODEX);
fs.writeFileSync(path.join(H, '.cursor/mcp.json'), '{ // ghi chú\n "mcpServers": {} }');
const env = { ...process.env, HOME: H, USERPROFILE: H, APPDATA: '', LOCALAPPDATA: '' }; delete env.APPDATA; delete env.LOCALAPPDATA;
const open = async () => { const app = await _electron.launch({ env, args: ['.', '--no-sandbox', '--lang=vi', `--user-data-dir=${U}`] }); const page = await app.firstWindow(); page.on('pageerror', (e) => errs.push(e.message)); page.on('console', (m) => m.type() === 'error' && errs.push(m.text())); await page.setViewportSize({ width: 1440, height: 900 }); await page.waitForTimeout(900); return [app, page]; };
const errs = [], must = (ok, m) => { console.log(ok ? 'OK  ' : 'FAIL', m); if (!ok) process.exitCode = 1; };
let [app, page] = await open();
const shot = (n) => page.screenshot({ path: path.join(D, `agent-${n}.png`) }), tab = (n) => page.getByRole('tab', { name: n }).click(), rows = () => page.locator('.row.dst .x').allInnerTexts();
const pick = (f) => app.evaluate(({ dialog }, p) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [p] }); }, f), menu = async (n) => { await page.getByRole('button', { name: 'Mở', exact: true }).click(); await page.locator('[role=menuitem]').filter({ has: page.getByText(n, { exact: true }) }).click(); };

// ----- nối app
await tab('Dịch'); await page.getByRole('radio', { name: 'App AI của bạn' }).click(); await page.waitForTimeout(400);
must((await page.locator('.agents li').count()) === 4, 'tìm ra 4 app AI trên máy'); await shot('chua-noi');
await page.getByRole('button', { name: 'Nối Antigravity' }).click(); await page.locator('.next').waitFor(); await shot('da-noi');
const gem = JSON.parse(fs.readFileSync(path.join(H, '.gemini/config/mcp_config.json'))).mcpServers['phude-studio']; must(gem.env.ELECTRON_RUN_AS_NODE === '1' && fs.existsSync(gem.args[0]), 'Antigravity: file trống được điền đúng');
must(fs.readFileSync(path.join(H, '.agents/skills/phude-studio/SKILL.md'), 'utf8').startsWith('---\nname: phude-studio'), 'skill đã cài');
await page.getByRole('button', { name: 'Nối ChatGPT' }).click(); await page.waitForTimeout(400); const toml = fs.readFileSync(path.join(H, '.codex/config.toml'), 'utf8'); must(toml.startsWith(CODEX.trimEnd()) && toml.includes('[mcp_servers.phude-studio.env]'), 'ChatGPT/Codex: thêm vào cuối, giữ nguyên phần cũ');
await page.getByRole('button', { name: 'Nối Cursor' }).click(); await page.waitForTimeout(400); must(fs.readFileSync(path.join(H, '.cursor/mcp.json'), 'utf8').startsWith('{ // ghi chú') && (await page.locator('.toast').allInnerTexts()).join().includes('chưa sửa gì'), 'Cursor: file có ghi chú thì không đụng vào, báo rõ');
await app.evaluate(({ shell }) => { shell.openPath = async (f) => { globalThis.opened = f; return ''; }; }); await page.getByRole('button', { name: 'Nối Claude' }).click(); await page.waitForTimeout(600);
const pack = await app.evaluate(() => globalThis.opened); must(execFileSync('unzip', ['-t', pack]).toString().includes('No errors'), 'Claude: gói .mcpb hợp lệ'); fs.copyFileSync(pack, path.join(D, 'goi.mcpb'));
await page.locator('.agents li', { hasText: 'ChatGPT' }).getByRole('button', { name: 'Gỡ' }).click(); await page.waitForTimeout(400); must(fs.readFileSync(path.join(H, '.codex/config.toml'), 'utf8').trim() === CODEX.trim(), 'gỡ ra thì file như ban đầu'); must(fs.existsSync(path.join(H, '.agents/skills/phude-studio')), 'skill còn vì Antigravity đang dùng');

// ----- app AI gọi tới, đúng cách Antigravity chạy
const start = async (name) => { const c = new Client({ name, version: '1' }); await c.connect(new StdioClientTransport({ command: gem.command, args: gem.args, env: { ...env, ...gem.env }, stderr: 'inherit' })); return c; };
const c = await start('antigravity-client'), use = async (name, args = {}) => { const r = await c.callTool({ name, arguments: args }); return { ...r, text: r.content[0].text }; };
must((await c.listTools()).tools.length === 7 && /phude_start once/.test(c.getInstructions()) && (await c.listPrompts()).prompts.length === 2, 'cầu nối khai báo công cụ, lời dặn, câu lệnh mẫu');
let r = await use('phude_start'); must(r.isError && /No original subtitles/.test(r.text), 'chưa có phụ đề thì nói rõ');
await pick(path.join(S, 'Ed Show S01E01.mp4')); await menu('Video'); await page.waitForTimeout(2500); await pick(srt); await menu('Phụ đề gốc'); await page.locator('.row').first().waitFor(); await tab('Dịch');
await page.getByRole('radio', { name: 'Hài, lầy' }).click();
r = await use('phude_start'); must(/Ed Show S01E01/.test(r.text) && /hợp phim hài/.test(r.text) && /table is empty/.test(r.text), 'lời dặn đi kèm văn phong đã chọn'); console.log('      lời dặn dài', r.text.length, 'ký tự');
r = await use('phude_read', { count: 300 }); must(/^Lines 1 to \d+ of/.test(r.text), 'đọc lời thoại'); console.log('     ', r.text.split('\n').slice(0, 3).join(' | '));
r = await use('phude_cast', { characters: [{ name: 'Ed', gender: 'nam', about: 'ngốc nghếch' }, { name: 'Eddy', gender: 'nam' }], pairs: [{ from: 'Ed', to: 'Eddy', self: 'tớ', call: 'cậu' }], terms: [{ src: 'Jawbreaker', vi: 'kẹo đá' }], lines: [{ i: 1, from: 'Ed', to: 'Eddy' }], brief: 'Ba cậu bé đi bán tranh.', memo: ['Ed hay nói lạc đề'] }); must(/"Ed Show": 2 new characters, 2 forms/.test(r.text), 'ghi nhân vật vào bảng theo tên phim');
r = await use('phude_frame', { i: 1 }); must(r.content[1]?.type === 'image' && r.content[1].data.length > 2000, `xem hình tại câu (${Math.round(r.content[1]?.data.length / 1365)} KB)`);
const items = (t) => [...t.matchAll(/^\{"i".*$/gm)].map((m) => JSON.parse(m[0])), jobOf = (t) => /job (\w+),/.exec(t)[1], vi = (x) => `Câu thoại tiếng Việt số ${x.i} nè`;
r = await use('phude_next', { count: 5 }); must(items(r.text)[0].who === 'Ed nói với Eddy', 'câu gửi đi có người nói'); let list = items(r.text), job = jobOf(r.text);
r = await use('phude_save', { job, count: 5, lines: [...list.map((x) => ({ i: x.i, t: vi(x) })), { i: 999, t: 'x' }] }); must(/no such line: 999/.test(r.text) && items(r.text).length > 0, 'lưu xong nhận luôn nhóm kế tiếp, báo dòng sai'); await page.waitForTimeout(200);
must((await rows()).some((t) => t.includes('số 1 nè')), 'câu dịch hiện ngay trong app'); await shot('dang-dich'); must(await page.locator('.agent .jobcard.run').count() === 1, 'thẻ tiến độ báo app nào đang dịch');
// người dùng sửa giữa chừng một câu đang nằm trong tay AI
await page.locator('.row.dst').first().click(); await page.locator('.editor.dst textarea').first().fill('Câu tôi tự sửa'); await page.waitForTimeout(150); await tab('Dịch');
r = await use('phude_save', { job, count: 120, lines: [{ i: 1, t: 'AI muốn đè' }, ...items(r.text).map((x) => ({ i: x.i, t: vi(x) }))] }); must(/user edited them: 1/.test(r.text), 'câu người dùng vừa sửa được giữ');
for (let n = 0; /Translate these/.test(r.text) && n < 10; n++) r = await use('phude_save', { job: jobOf(r.text), count: 120, lines: items(r.text).map((x) => ({ i: x.i, t: x.i === 12 ? 'Bạn có thể đi rồi đó.' : vi(x) })) });
must(/Polishing pass/.test(r.text) && !items(r.text).some((x) => x.i === 1), 'dịch hết thì app tự giao lượt trau chuốt, không cần nhắn thêm'); must(items(r.text).find((x) => x.i === 12).soi?.includes('mùi dịch'), 'máy soi ra câu còn mùi dịch'); must(await page.locator('.jobcard.ok').count() === 0, 'chưa trau chuốt xong thì chưa báo xong'); await page.waitForTimeout(300); await shot('trau-chuot'); must(/đang trau chuốt/.test(await page.locator('.agent .jobcard.run').innerText()), 'thẻ tiến độ ghi đang trau chuốt');
for (let n = 0; items(r.text).length && n < 10; n++) r = await use('phude_save', { job: jobOf(r.text), lines: items(r.text).filter((x) => x.i === 12).map((x) => ({ i: 12, t: 'Lượn được rồi đó.' })) });
must(/ALL DONE/.test(r.text) && / 0 drafts/.test(r.text), 'chỉ gửi câu cần sửa, phần còn lại được coi là ổn'); await page.waitForTimeout(300); must((await rows()).includes('Câu tôi tự sửa') && !(await rows()).join().includes('đè'), 'bản sửa còn nguyên'); must(await page.locator('.jobcard.ok').count() === 1, 'app báo xong'); await shot('xong'); console.log('     ', (await page.locator('.jobcard.ok').innerText()).replace(/\n+/g, ' | '));
r = await use('phude_next', { mode: 'review', count: 120 }); const ed = items(r.text)[0]; must(!!ed.nhap && ed.i !== 1, 'rà lại: có bản hiện tại, bỏ qua câu đã sửa'); r = await use('phude_save', { job: jobOf(r.text), mode: 'review', lines: [{ i: ed.i, t: 'Câu đã trau chuốt' }] }); await page.waitForTimeout(200); must((await rows()).includes('Câu đã trau chuốt') && (await rows()).join().includes('số 5 nè'), 'chỉ đổi đúng câu được sửa');
r = await use('phude_save', { job: 'ksai', lines: [] }); must(r.isError, 'mã lượt cũ bị từ chối');
await page.getByRole('button', { name: 'Trau chuốt lại cả bản' }).click(); await page.waitForTimeout(300); r = await use('phude_next'); must(/Polishing pass/.test(r.text) && !items(r.text).some((x) => x.i === 1), 'bấm trau chuốt lại: cả bản thành bản nháp, trừ câu đã tự sửa'); r = await use('phude_save', { job: jobOf(r.text), lines: [] }); must(/ALL DONE/.test(r.text), 'gửi danh sách rỗng là duyệt hết');
// đóng cửa, mở lại
await page.getByLabel('Cho app AI kết nối').uncheck(); await page.waitForTimeout(300); r = await use('phude_status'); must(r.isError && /not open/.test(r.text), 'tắt kết nối thì AI bị chặn'); await page.getByLabel('Cho app AI kết nối').check(); await page.waitForTimeout(300); r = await use('phude_status'); must(!r.isError, 'bật lại thì cùng cầu nối chạy tiếp');
await c.close();
await app.evaluate(({ dialog }) => { dialog.showMessageBoxSync = () => 1; }); await app.close();
[app, page] = await open(); const ask = page.locator('dialog.ask'); if (await ask.count()) await ask.getByRole('button', { name: 'Bỏ bản nháp' }).click();
const c2 = await start('claude-ai'); must((await c2.callTool({ name: 'phude_status', arguments: {} })).content[0].text.includes('No original subtitles'), 'mở lại app thì cửa tự mở như lần trước'); await c2.close();
await pick(srt); await menu('Phụ đề gốc'); await page.locator('.row').first().waitFor(); await tab('Dịch'); await page.locator('details', { hasText: 'Dùng khung chat trên web' }).locator('summary').first().click();
await page.getByRole('button', { name: 'Chép nhóm câu đầu' }).click(); await page.waitForTimeout(300); const sent = await app.evaluate(({ clipboard }) => clipboard.readText()); must(items(sent).length > 5 && /khối code/.test(sent) && /buột miệng/.test(sent), 'chép đủ lời dặn và câu cần dịch'); await shot('chat');
await app.evaluate(({ clipboard }, t) => clipboard.writeText(t), 'Đây:\n```\n' + items(sent).map((x) => `${x.i}|${vi(x)}`).join('\n') + '\n```'); await page.getByRole('button', { name: 'Dán câu trả lời' }).click(); await page.waitForTimeout(500); must((await rows()).length >= items(sent).length - 2 && (await page.locator('.jobcard.ok').count()) === 1, 'dán câu trả lời là xong'); await shot('chat-xong');
must(!errs.length, 'không có lỗi giao diện ' + errs.join(' ; ')); await app.evaluate(({ dialog }) => { dialog.showMessageBoxSync = () => 1; }); await app.close();
