import { create } from 'zustand';
import { tx } from '../core/i18n';
import { checkLines, chatText, count, fits, guide, Job, missingOf, Mode, newJob, nextBatch, parseReply, Reply, Rules, siblings, todo, toScan, View } from '../core/agent';
import { absorb, markSpeakers, mergeMemo, tasteOf } from '../core/cast';
import type { Accent, Tone } from '../core/style';
import { formatTime } from '../core/srt';
import { current, learn, putSeries, seriesById, shrink, startSeries, useThis } from './cast';
import { edit, endGesture, finish, get, set, toast } from './store';
import { call, on } from './native';
import { agentAdvance, useFlow } from './flow';
import { keep, pref } from './prefs';
import { keepSounds, placer, prefs } from './translate';

export interface AgentApp { id: string; name: string; found: boolean; state: 'no' | 'yes' | 'old' }
interface State { on: boolean; apps: AgentApp[]; /** App AI vừa gọi tới, và lúc nào */ who: string; at: number; /** Số câu đã nhận trong lượt này */ got: number; doing: string; phase: 'translate' | 'polish'; /** Đang chờ dán câu trả lời từ khung chat */ chat: { job: Job; lines: number[] } | null; /** Câu người dùng bảo dịch lại */ want: Set<string> }
export const useAgent = create<State>(() => ({ on: false, apps: [], who: '', at: 0, got: 0, doing: '', phase: 'translate', chat: null, want: new Set() }));
const put = useAgent.setState;

let jobs: Job[] = [];
function jobNow(): Job {
  const src = get().src, j = jobs.find((x) => fits(x, src));
  if (j) return j;
  const n = newJob(src);
  jobs = [n, ...jobs].slice(0, 5);
  return n;
}
const view = (): View => { const s = get(), p = prefs(); return { src: s.src, dst: s.dst, to: p.to, from: p.from, series: current(), want: useAgent.getState().want }; };
const wishes = (): Rules => { const s = get(), p = prefs(); return { ...p, tone: p.tone as Tone, accent: p.accent as Accent, brief: s.brief, taste: [...(current()?.taste ?? []), ...tasteOf(s.src, s.dst)] }; };
const rules = () => guide(view(), wishes());
const report = () => { const c = count(view()); return `${c.total} original lines, ${c.total - c.missing} translated, ${c.missing} missing, ${c.rough} drafts to polish, ${c.own} edited by the user.`; };
/** Không nói rõ việc gì thì app tự xếp: dịch cho hết trước, rồi trau chuốt những câu còn là bản nháp. */
const modeOf = (m: unknown): Mode => (m === 'review' || m === 'rough' ? m : missingOf(view()).length || !todo(jobNow(), view(), 'rough').length ? 'translate' : 'rough');
const batch = (m: unknown, n: unknown, from?: unknown) => {
  const mode = modeOf(m), b = nextBatch(jobNow(), view(), mode, Number(n) || 60, Number(from) || 1, wishes());
  put({ phase: mode === 'translate' ? 'translate' : 'polish' });
  if (b.lines.length) return b.text;
  return `ALL DONE. ${report()} Tell the user briefly that it is finished and which lines you are unsure about.`;
};

/** Đưa những dòng dùng được vào dự án, qua đúng đường mà bản dịch của Gemini đi: ngắt câu, căn giờ, giữ câu người dùng sửa. */
function save(j: Job, given: unknown, force?: boolean, web = false): { n: number; passed: number; notes: string[] } {
  const drafting = !web && j.last?.mode === 'translate' && prefs().polish, { ok, notes } = checkLines(j, view(), given, force, drafting), place = placer(get().dst, true);
  const made = [...siblings(j, view(), ok), ...ok].flatMap(([k, t]) => j.plan.take(k, [t], [drafting]));
  // Một dòng có thể cho ra cùng một câu hai lần (câu hai người nói): lấy bản cuối
  place([...new Map(made.map((d) => [d.id, d])).values()]);
  // Lượt trau chuốt: dòng AI không gửi lại nghĩa là đã ổn, hết nợ
  let passed = 0;
  // Chỉ tính khi AI đang trả lời đúng nhóm này, không phải sửa muộn một câu của nhóm trước
  if (j.last?.mode === 'rough' && (Array.isArray(given) ? given : []).every((x) => j.last!.lines.includes(Number(x?.i) - 1))) {
    const ids = new Set(j.last.lines.flatMap((k) => j.plan.unitOf[k].map((c) => c.id))), dst = get().dst, owe = dst.filter((d) => d.rough && d.srcIds.some((id) => ids.has(id)));
    passed = owe.length;
    if (passed) edit({ dst: dst.map((d) => (owe.includes(d) ? { ...d, rough: undefined } : d)) }, 'translate');
  }
  endGesture();
  const got = new Set(made.flatMap((d) => d.srcIds)), { want } = useAgent.getState();
  if (want.size) put({ want: new Set([...want].filter((id) => !got.has(id))) });
  return { n: ok.length, passed, notes };
}
const done = (by: string) => {
  if (useFlow.getState().agent) return; // làm nhiều tập: app tự lưu rồi mở tập kế, báo một lần khi xong cả loạt
  const s = get(), c = count(view());
  if (c.missing || !c.total || (prefs().polish && todo(jobNow(), view(), 'rough').length)) return;
  learn(); keepSounds();
  finish('translate', true, tx`${by} đã dịch đủ ${c.total} câu. Lướt lại một lượt rồi lưu dự án.`);
  if (s.tab !== 'translate') toast(tx`${by} đã dịch đủ ${c.total} câu. Lướt lại một lượt rồi lưu dự án.`);
};

/** Hết câu ở tập này mà còn tập khác trong loạt thì chuyển sang tập đó. */
const onward = async (text: string) => (text.startsWith('ALL DONE') ? (await agentAdvance()) ?? text : text);

/** Ghi nhân vật, xưng hô, từ riêng, ghi nhớ. Phim chưa có bảng thì tạo bảng mới theo tên file. */
function remember(a: any): string {
  const s = get(), had = current() ?? startSeries(s.videoPath), { scan, units } = toScan(jobNow(), a), r = absorb(had, scan), memo = mergeMemo(had.memo, Array.isArray(a?.memo) ? a.memo.filter((x: unknown) => typeof x === 'string') : []);
  putSeries({ ...r.series, memo });
  if (s.series !== had.id) useThis(had.id);
  if (units.length) { edit({ src: markSpeakers(get().src, r.series, units, scan) }, 'cast'); endGesture(); }
  if (typeof a?.brief === 'string' && a.brief.trim()) set({ brief: a.brief.trim().slice(0, 1500), dirty: true });
  const now = seriesById(had.id)!;
  return `Saved to the table "${now.name}": ${r.added.length} new characters, ${now.rels.length - had.rels.length} forms of address (missing reply directions are guessed), ${(now.terms?.length ?? 0) - (had.terms?.length ?? 0)} terms, ${memo.length - (had.memo?.length ?? 0)} notes, ${units.length} lines marked. Entries that already existed were kept as they are.`;
}

const TOOL: Record<string, (a: any, by: string) => Reply | Promise<Reply>> = {
  phude_start: () => {
    const s = get(), p = prefs(), sr = current();
    return { text: [
      `Open: ${s.video?.name ?? s.videoPath?.replace(/^.*[\\/]/, '') ?? 'subtitles only, no video'}. Translate into: ${p.toName}. ${report()}`,
      sr && sr.chars.length ? `Character table in use: "${sr.name}", ${sr.chars.length} characters. No need to work them out again.` : 'The character table is empty. First read about 200 lines with phude_read, then save characters, forms of address, terms and a brief with phude_cast.',
      rules(), p.polish ? 'After the last line is translated the app sends the drafts back to you for a polishing pass. Do it in the same run.' : '', 'NEXT STEP: call phude_next.',
    ].filter(Boolean).join('\n\n') };
  },
  phude_status: () => ({ text: report() }),
  phude_next: async (a) => ({ text: await onward(batch(a.mode, a.count, a.from)) }),
  phude_save: async (a, by) => {
    const j = jobs.find((x) => x.id === a.job);
    if (!j) return { error: true, text: 'This job code is no longer valid, probably because PhuDe Studio was restarted. Nothing was saved. Call phude_next for a new one; finished lines are kept.' };
    const r = save(j, a.lines, a.force === true), moved = !fits(j, get().src);
    put((s) => ({ got: s.got + r.n }));
    if (r.n || r.passed) done(by);
    return { text: [`Saved ${r.n} lines.${r.passed ? ' The rest of the batch is accepted as it was.' : ''}`, ...r.notes, moved ? 'The original subtitles changed since this batch was sent, so line numbers are new.' : '', a.next === false ? report() : await onward(batch(a.mode, a.count))].filter(Boolean).join('\n\n') };
  },
  phude_read: (a) => {
    const j = jobNow(), from = Math.max(1, Math.floor(Number(a.from) || 1)), n = Math.min(300, Math.max(1, Math.floor(Number(a.count) || 200))), part = j.plan.lines.slice(from - 1, from - 1 + n);
    return { text: `Lines ${from} to ${from + part.length - 1} of ${j.plan.lines.length}:\n${part.map((t, k) => `${from + k} [${formatTime(j.plan.unitOf[from - 1 + k][0].start, '.').slice(0, 8)}] ${t.replace(/\s*\n\s*/g, ' ')}`).join('\n')}` };
  },
  phude_cast: (a) => ({ text: remember(a) }),
  phude_frame: async (a) => {
    const v = get().video, u = jobNow().plan.unitOf[Number(a.i) - 1];
    if (!v) return { error: true, text: 'No video is open, only subtitles.' };
    if (!u) return { error: true, text: 'No such line.' };
    const at = (u[0].start + u[u.length - 1].end) / 2;
    return { text: `The video at ${formatTime(at, '.').slice(0, 8)}, line ${a.i}.`, image: (await shrink(await call<string>('frame', v.path, at), undefined, 768)).split(',')[1] };
  },
};
const NAMES: [RegExp, string][] = [[/antigravity/i, 'Antigravity'], [/claude.?code/i, 'Claude Code'], [/claude/i, 'Claude'], [/codex|chatgpt|openai/i, 'ChatGPT'], [/cursor/i, 'Cursor'], [/gemini/i, 'Gemini CLI'], [/code|copilot/i, 'VS Code']];
const nameOf = (c: string) => NAMES.find(([r]) => r.test(c))?.[1] ?? (c || tx('AI bên ngoài'));
const LABEL: Record<string, string> = { phude_start: tx('đang đọc yêu cầu'), phude_next: tx('đang dịch'), phude_save: tx('đang dịch'), phude_read: tx('đang đọc lời thoại'), phude_cast: tx('đang ghi nhân vật'), phude_frame: tx('đang xem hình') };

export async function answer(client: string, tool: string, args: unknown): Promise<Reply> {
  const by = nameOf(client), s = get(), f = TOOL[tool];
  if (!f) return { error: true, text: `Unknown tool ${tool}.` };
  const fresh = Date.now() - useAgent.getState().at > 10 * 60e3 || useAgent.getState().who !== by;
  put((x) => ({ who: by, at: Date.now(), doing: LABEL[tool] ?? x.doing, ...(fresh || tool === 'phude_start' ? { got: 0 } : {}) }));
  keep('agentSeen', JSON.stringify({ ...JSON.parse(pref('agentSeen', '{}')), [by]: Date.now() }));
  if (fresh) toast(tx`${by} đã kết nối với app.`);
  if (!s.src.length) return { error: true, text: 'No original subtitles are open in PhuDe Studio. Ask the user to open a subtitle file there (or create one from the audio in the Translate tab), then try again.' };
  const busy = s.busy.translate ? 'translating with another engine' : s.busy.cast ? 'identifying characters' : s.busy.asr ? 'still listening to the audio to create the original subtitles' : '';
  if (busy && tool !== 'phude_status') return { error: true, text: `PhuDe Studio is ${busy}. Ask the user to wait for it to finish or press Stop, then try again.` };
  try { return await f(args && typeof args === 'object' ? args : {}, by); } catch (e: any) { return { error: true, text: String(e?.message ?? e) }; }
}
on('agent', async (id: number, client: string, tool: string, args: unknown) => { const r = await answer(client, tool, args); call('agentReply', id, r).catch(() => {}); });
on('agentGone', () => put({ doing: '' }));

export const loadApps = async () => put({ apps: await call<AgentApp[]>('agentApps') });
/** Bật hay tắt cửa cho AI bên ngoài. Nhớ cho lần mở app sau. */
export async function setAgent(v: boolean) { await call('agentOn', v); keep('agentOn', v ? '1' : '0'); put({ on: v }); }
export async function resumeAgent() { if (pref('agentOn', '0') === '1') await setAgent(true); }
export const seenAt = (name: string): number => { try { return JSON.parse(pref('agentSeen', '{}'))[name] ?? 0; } catch { return 0; } };

/** Coi cả bản dịch đang có là bản nháp để trau chuốt lại. Câu người dùng tự sửa thì không đụng. Trả về số câu. */
export function redraft(): number {
  const owns = (d: { mine?: boolean; locked?: boolean; manual?: boolean }) => d.mine || d.locked || d.manual, { dst } = get(), n = dst.filter((d) => d.srcIds.length && !owns(d)).length;
  if (n) { edit({ dst: dst.map((d) => (d.srcIds.length && !owns(d) ? { ...d, rough: true } : d)) }); endGesture(); }
  return n;
}

// ---------- Chép dán qua khung chat ----------
/** Chép nhóm câu kế tiếp. first: đoạn chat mới nên kèm cả lời dặn. */
export async function copyBatch(first: boolean) {
  const j = jobNow(), b = nextBatch(j, view(), 'translate', 100, 1, first ? undefined : wishes());
  if (!b.lines.length) { put({ chat: null }); return done(tx('AI của bạn')); }
  await call('copy', chatText(b.text, rules(), first));
  put({ chat: { job: j, lines: b.lines } });
}
/** Dán câu trả lời, lưu rồi chép luôn nhóm kế tiếp. */
export async function pasteReply(text: string) {
  const { chat } = useAgent.getState();
  if (!chat) return;
  const got = parseReply(text).filter((x) => chat.lines.includes(x.i - 1));
  if (!got.length) throw new Error(tx('Không thấy câu dịch nào trong phần vừa dán. Chép nguyên khối trả lời của AI, mỗi dòng bắt đầu bằng số câu.'));
  const r = save(chat.job, got, false, true), left = missingOf(view()).length;
  toast(tx`Đã nhận ${r.n}/${chat.lines.length} câu.${left ? tx` Còn ${left} câu, nhóm kế tiếp đã được chép, dán vào khung chat.` : ''}`);
  await copyBatch(false);
}
