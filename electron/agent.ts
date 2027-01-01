import { app, shell } from 'electron';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { existsSync, promises as fs, readdirSync } from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { crc32 } from 'node:zlib';
import type { Reply } from '../src/core/agent';
import SKILL from '../skills/phude-studio/SKILL.md';

/** Cửa cho app AI bên ngoài: một ống nội bộ trên máy (không phải cổng mạng), ai vào phải có mã đổi mới mỗi lần bật. */
type Ask = (client: string, tool: string, args: unknown) => Promise<Reply>;
let server: net.Server | null = null;
const socks = new Set<net.Socket>();
const noteFile = () => path.join(app.getPath('userData'), 'agent.json');

export async function agentOn(ask: Ask) {
  if (server) return;
  const tag = createHash('sha1').update(app.getPath('userData')).digest('hex').slice(0, 12), token = randomBytes(24).toString('hex');
  const pipe = process.platform === 'win32' ? `\\\\.\\pipe\\phude-studio-${tag}` : path.join(os.tmpdir(), `phude-${tag}.sock`);
  if (process.platform !== 'win32') await fs.rm(pipe, { force: true });
  const s = net.createServer((c) => {
    let buf = '', client: string | null = null;
    socks.add(c); c.setEncoding('utf8');
    c.on('error', () => {}); c.on('close', () => socks.delete(c));
    const hello = setTimeout(() => { if (client == null) c.destroy(); }, 5000);
    c.on('data', (d: string) => {
      buf += d;
      if (buf.length > 4e6) return c.destroy();
      const parts = buf.split('\n'); buf = parts.pop()!;
      for (const p of parts) {
        let m: any;
        try { m = JSON.parse(p); } catch { return c.destroy(); }
        if (client == null) {
          const a = Buffer.from(String(m.token ?? '')), b = Buffer.from(token);
          if (a.length !== b.length || !timingSafeEqual(a, b)) return c.destroy();
          client = String(m.client ?? '').slice(0, 80); clearTimeout(hello); continue;
        }
        ask(client, String(m.tool), m.args).catch((e): Reply => ({ error: true, text: String(e?.message ?? e) })).then((reply) => { if (!c.destroyed) c.write(JSON.stringify({ id: m.id, reply }) + '\n'); });
      }
    });
  });
  await new Promise<void>((ok, no) => { s.once('error', no); s.listen(pipe, ok); });
  server = s;
  await fs.writeFile(noteFile(), JSON.stringify({ pipe, token }), { mode: 0o600 });
}
export async function agentOff() {
  const s = server; server = null;
  for (const c of socks) c.destroy();
  await fs.rm(noteFile(), { force: true }).catch(() => {});
  if (s) await new Promise((ok) => s.close(ok));
}

// ---------- Gắn vào từng app AI ----------
const KEY = 'phude-studio';
const script = () => (app.isPackaged ? path.join(process.resourcesPath, 'mcp', 'phude-mcp.cjs') : path.join(__dirname, 'phude-mcp.cjs'));
/** App dùng chính file chạy của mình làm Node, nên máy người dùng không cần cài gì thêm. */
const entry = () => ({ command: process.execPath, args: [script()], env: { ELECTRON_RUN_AS_NODE: '1', PHUDE_DATA: app.getPath('userData') } });
const home = (...p: string[]) => path.join(os.homedir(), ...p), local = (...p: string[]) => path.join(process.env.LOCALAPPDATA ?? home('AppData', 'Local'), ...p), roaming = (...p: string[]) => path.join(process.env.APPDATA ?? home('AppData', 'Roaming'), ...p);
const any = (...p: string[]) => p.some((x) => existsSync(x));

interface Kind { id: string; name: string; file?: () => string; found: () => boolean; skills?: () => string }
const KINDS: Kind[] = [
  { id: 'antigravity', name: 'Antigravity', file: () => home('.gemini', 'config', 'mcp_config.json'), skills: () => home('.agents', 'skills'), found: () => any(home('.gemini', 'config'), home('.gemini', 'antigravity'), local('Programs', 'antigravity')) },
  { id: 'claude', name: 'Claude', found: () => any(roaming('Claude'), local('Claude'), local('AnthropicClaude')) || (() => { try { return readdirSync(local('Packages')).some((x) => /^Claude_/.test(x)); } catch { return false; } })() },
  { id: 'chatgpt', name: 'ChatGPT', file: () => home('.codex', 'config.toml'), skills: () => home('.agents', 'skills'), found: () => any(home('.codex')) || (() => { try { return readdirSync(local('Packages')).some((x) => /OpenAI/i.test(x)); } catch { return false; } })() },
  { id: 'cursor', name: 'Cursor', file: () => home('.cursor', 'mcp.json'), skills: () => home('.agents', 'skills'), found: () => any(home('.cursor'), local('Programs', 'cursor')) },
];
const kind = (id: string) => { const k = KINDS.find((x) => x.id === id); if (!k) throw new Error('Không biết app này.'); return k; };
const read = async (f: string) => fs.readFile(f, 'utf8').catch((e) => { if (e.code === 'ENOENT') return ''; throw e; });
const json = (text: string, f: string): any => {
  if (!text.trim()) return {};
  try { const o = JSON.parse(text.replace(/^\uFEFF/, '')); if (o && typeof o === 'object' && !Array.isArray(o)) return o; } catch { /* báo bên dưới */ }
  throw new Error(`File cài đặt ${f} có phần app không đọc được nên chưa sửa gì. Chép cấu hình ở mục "App khác" rồi thêm tay.`);
};
/** Bỏ các mục của PhuDe Studio khỏi file TOML, giữ nguyên từng chữ của phần còn lại. */
export function dropToml(text: string): string {
  let skip = false;
  return text.split('\n').filter((l) => { const m = /^\s*\[+\s*([^\]]+?)\s*\]+/.exec(l); if (m) skip = /^mcp_servers\.("phude-studio"|phude-studio)(\.|$)/.test(m[1]); return !skip; }).join('\n').replace(/\n{3,}$/, '\n');
}
const toml = () => { const e = entry(), q = JSON.stringify; return `[mcp_servers.${KEY}]\ncommand = ${q(e.command)}\nargs = [${e.args.map((x) => q(x)).join(', ')}]\n\n[mcp_servers.${KEY}.env]\n${Object.entries(e.env).map(([k, v]) => `${k} = ${q(v)}`).join('\n')}\n`; };

/** Ghi file cài đặt của app khác: giữ một bản gốc bên cạnh, ghi tạm rồi đổi tên để không bao giờ dở dang. */
async function write(f: string, text: string) {
  await fs.mkdir(path.dirname(f), { recursive: true });
  const real = await fs.realpath(f).catch(() => f);
  if (existsSync(real) && !existsSync(real + '.phude-goc')) await fs.copyFile(real, real + '.phude-goc');
  await fs.writeFile(real + '.phude-tmp', text, 'utf8'); await fs.rename(real + '.phude-tmp', real);
}
export async function agentApps() {
  return Promise.all(KINDS.map(async (k) => {
    let state: 'no' | 'yes' | 'old' = 'no';
    if (k.file) try {
      const f = k.file(), t = await read(f), e = entry();
      if (k.id === 'chatgpt') state = t.includes(toml().trim()) ? 'yes' : dropToml(t) !== t.replace(/\n{3,}$/, '\n') ? 'old' : 'no';
      else { const m = json(t, f).mcpServers?.[KEY]; state = !m ? 'no' : m.command === e.command && m.args?.[0] === e.args[0] && m.env?.PHUDE_DATA === e.env.PHUDE_DATA ? 'yes' : 'old'; }
    } catch { /* đọc không được thì coi như chưa nối */ }
    return { id: k.id, name: k.name, found: k.found(), state };
  }));
}
export async function agentLink(id: string) {
  const k = kind(id);
  if (!k.file) return openBundle();
  const f = k.file(), t = await read(f);
  if (id === 'chatgpt') { const rest = dropToml(t).trimEnd(); await write(f, (rest ? rest + '\n\n' : '') + toml()); } else {
    const o = json(t, f);
    await write(f, JSON.stringify({ ...o, mcpServers: { ...o.mcpServers, [KEY]: { ...o.mcpServers?.[KEY], ...entry() } } }, null, 2) + '\n');
  }
  const dir = path.join(k.skills!(), KEY);
  await fs.mkdir(dir, { recursive: true }); await fs.writeFile(path.join(dir, 'SKILL.md'), SKILL);
}
export async function agentUnlink(id: string) {
  const k = kind(id);
  if (!k.file) return;
  const f = k.file(), t = await read(f);
  if (id === 'chatgpt') await write(f, dropToml(t)); else { const o = json(t, f); if (o.mcpServers) delete o.mcpServers[KEY]; await write(f, JSON.stringify(o, null, 2) + '\n'); }
  // Skill dùng chung: chỉ gỡ khi không còn app nào nối
  if (!(await agentApps()).some((a) => a.state !== 'no')) await fs.rm(path.join(k.skills!(), KEY), { recursive: true, force: true });
}
/** Cấu hình để tự thêm vào app khác. */
export const agentSnippet = () => { const e = entry(), q = (x: string) => `"${x}"`; return {
  json: JSON.stringify({ mcpServers: { [KEY]: e } }, null, 2),
  claudeCode: `claude mcp add ${KEY} --scope user ${Object.entries(e.env).map(([k, v]) => `--env ${q(`${k}=${v}`)}`).join(' ')} -- ${q(e.command)} ${q(e.args[0])}`,
}; };

/** File zip không nén, đủ cho gói cài của Claude. */
export function zip(files: [string, Buffer][]): Buffer {
  const out: Buffer[] = [], dir: Buffer[] = [];
  let at = 0;
  for (const [name, data] of files) {
    const n = Buffer.from(name), h = Buffer.alloc(26);
    h.writeUInt16LE(20, 0); h.writeUInt16LE(0x800, 2); h.writeUInt16LE(0x21, 8); h.writeUInt32LE(crc32(data), 10); h.writeUInt32LE(data.length, 14); h.writeUInt32LE(data.length, 18); h.writeUInt16LE(n.length, 22);
    const c = Buffer.alloc(14); c.writeUInt32LE(at, 10);
    out.push(Buffer.from('PK\x03\x04'), h, n, data);
    dir.push(Buffer.from('PK\x01\x02\x14\x00', 'latin1'), h, c, n);
    at += 30 + n.length + data.length;
  }
  const d = Buffer.concat(dir), e = Buffer.alloc(18);
  e.writeUInt16LE(files.length, 4); e.writeUInt16LE(files.length, 6); e.writeUInt32LE(d.length, 8); e.writeUInt32LE(at, 12);
  return Buffer.concat([...out, d, Buffer.from('PK\x05\x06'), e]);
}
/** Claude Desktop nhận gói .mcpb: mở ra là hiện hộp cài, người dùng bấm Install. Gói chạy bằng Node có sẵn trong Claude. */
export async function bundle(): Promise<string> {
  const e = entry(), f = path.join(app.getPath('userData'), 'PhuDe Studio.mcpb');
  const manifest = { manifest_version: '0.3', name: KEY, display_name: 'PhuDe Studio', version: app.getVersion(), description: 'Dịch và trau chuốt phụ đề đang mở trong PhuDe Studio', author: { name: 'RyanTran-825', url: 'https://github.com/RyanTran-825/phude-studio' }, icon: 'icon.png',
    server: { type: 'node', entry_point: 'server/index.cjs', mcp_config: { command: 'node', args: ['${__dirname}/server/index.cjs'], env: { PHUDE_DATA: e.env.PHUDE_DATA } } }, tools_generated: true, prompts_generated: true, compatibility: { platforms: ['win32', 'darwin', 'linux'] }, license: 'MIT' };
  await fs.writeFile(f, zip([['manifest.json', Buffer.from(JSON.stringify(manifest, null, 2))], ['server/index.cjs', await fs.readFile(script())], ['icon.png', await fs.readFile(path.join(__dirname, '../build/icon.png'))]]));
  return f;
}
async function openBundle() {
  const f = await bundle(), err = await shell.openPath(f);
  if (err) { shell.showItemInFolder(f); throw new Error('Windows chưa biết mở gói này bằng Claude. Thư mục chứa gói đã mở ra: kéo file PhuDe Studio.mcpb thả vào cửa sổ Claude.'); }
}
