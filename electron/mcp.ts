/**
 * Cầu nối MCP: app AI (Antigravity, Claude, ChatGPT, Cursor...) tự chạy file này và nói chuyện qua stdin/stdout.
 * File này chỉ chuyển lời tới PhuDe Studio đang mở qua một ống nội bộ trên máy, không mở cổng mạng, không biết gì về tài khoản AI.
 */
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { CallToolRequestSchema, GetPromptRequestSchema, ListPromptsRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { readFileSync } from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { INSTRUCTIONS, Reply, TOOLS } from '../src/core/agent';

const CLOSED = 'PhuDe Studio is not open, or connecting AI apps is turned off in it. Ask the user to open PhuDe Studio, load a subtitle file and turn on "Cho app AI kết nối" (Let AI apps connect) in the Translate tab. Then try again.';
let line: net.Socket | null = null, count = 0;
const waiting = new Map<number, (r: Reply) => void>();

function connect(): Promise<net.Socket> {
  if (line && !line.destroyed) return Promise.resolve(line);
  return new Promise((ok, no) => {
    const { pipe, token } = JSON.parse(readFileSync(path.join(process.env.PHUDE_DATA ?? '', 'agent.json'), 'utf8'));
    const s = net.connect(pipe);
    let buf = '';
    s.setEncoding('utf8');
    s.once('error', no);
    s.once('connect', () => { s.write(JSON.stringify({ token, client: server.getClientVersion()?.name ?? '' }) + '\n'); line = s; ok(s); });
    s.on('data', (d: string) => {
      buf += d;
      const parts = buf.split('\n'); buf = parts.pop()!;
      for (const p of parts) try { const m = JSON.parse(p); waiting.get(m.id)?.(m.reply); waiting.delete(m.id); } catch { /* dòng hỏng */ }
    });
    s.on('close', () => { if (line === s) line = null; for (const f of waiting.values()) f({ error: true, text: CLOSED }); waiting.clear(); });
    s.on('error', () => {});
  });
}
async function ask(tool: string, args: unknown): Promise<Reply> {
  let s: net.Socket;
  try { s = await connect(); } catch { return { error: true, text: CLOSED }; }
  return new Promise((ok) => { const id = ++count; waiting.set(id, ok); s.write(JSON.stringify({ id, tool, args }) + '\n'); });
}

const server = new Server({ name: 'phude-studio', title: 'PhuDe Studio', version: '1' }, { capabilities: { tools: {}, prompts: {} }, instructions: INSTRUCTIONS });
server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: TOOLS }));
server.setRequestHandler(CallToolRequestSchema, async ({ params }) => {
  const r = await ask(params.name, params.arguments ?? {});
  return { isError: !!r.error, content: [{ type: 'text' as const, text: r.text }, ...(r.image ? [{ type: 'image' as const, data: r.image, mimeType: 'image/jpeg' }] : [])] };
});
const PROMPTS = [
  { name: 'translate', title: 'Dịch phụ đề đang mở', description: 'Dịch hết phụ đề đang mở trong PhuDe Studio', text: 'Dịch hết phụ đề đang mở trong PhuDe Studio. Làm liền một mạch tới khi không còn câu nào, rồi báo ngắn gọn chỗ nào chưa chắc.' },
  { name: 'review', title: 'Trau chuốt bản dịch', description: 'Đọc lại bản dịch và sửa những câu chưa tự nhiên', text: 'Đọc lại toàn bộ bản dịch đang mở trong PhuDe Studio (phude_next, mode review) và chỉ sửa những câu nghe còn mùi dịch, sai xưng hô hoặc quá dài.' },
];
server.setRequestHandler(ListPromptsRequestSchema, async () => ({ prompts: PROMPTS.map(({ text: _, ...p }) => p) }));
server.setRequestHandler(GetPromptRequestSchema, async ({ params }) => { const p = PROMPTS.find((x) => x.name === params.name); if (!p) throw new Error('Unknown prompt'); return { messages: [{ role: 'user' as const, content: { type: 'text' as const, text: p.text } }] }; });

server.onclose = () => process.exit(0);
process.stdin.on('end', () => process.exit(0));
server.connect(new StdioServerTransport());
