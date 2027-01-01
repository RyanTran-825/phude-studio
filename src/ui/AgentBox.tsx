import { tx } from '../core/i18n';
import { useEffect, useState } from 'react';
import { AgentApp, copyBatch, loadApps, pasteReply, redraft, seenAt, setAgent, useAgent } from './agent';
import { guard, toast, useApp } from './store';
import { Check, Fold } from './bits';
import { speech } from '../core/sound';
import { call } from './native';

const ASK = tx('Dịch hết phụ đề đang mở trong PhuDe Studio. Làm liền một mạch tới khi không còn câu nào, rồi báo chỗ nào chưa chắc.');
const POLISH_ASK = tx('Trau chuốt bản dịch đang mở trong PhuDe Studio: gọi phude_start rồi phude_next, làm tới khi báo ALL DONE.');
const copy = (text: string, done: string) => guard(async () => { await call('copy', text); toast(done); });
/** Việc còn lại người dùng phải làm trong từng app sau khi nối. */
const AFTER: Record<string, string> = {
  antigravity: tx('Trong Antigravity: mở phần MCP Servers, bấm Refresh, rồi gửi câu lệnh bên dưới trong một cuộc trò chuyện mới.'),
  claude: tx('Claude sẽ hiện hộp cài PhuDe Studio, bấm Install. Xong thì gửi câu lệnh bên dưới trong một cuộc trò chuyện mới.'),
  chatgpt: tx('Tắt hẳn ChatGPT hoặc Codex rồi mở lại, sau đó gửi câu lệnh bên dưới.'),
  cursor: tx('Trong Cursor: mở Settings, mục MCP, bật phude-studio, rồi gửi câu lệnh bên dưới trong khung Agent.'),
};

/** Dịch bằng app AI người dùng đang có: nối app, đưa câu lệnh, xem tiến độ. */
export function AgentBox({ missing, rough }: { missing: number; rough: number }) {
  const { on, apps, who, at, got, doing, phase, chat } = useAgent(), src = useApp((s) => s.src), total = speech(src).length;
  const [step, setStep] = useState(''), [, tick] = useState(0);
  useEffect(() => { guard(loadApps); const id = setInterval(() => tick((n) => n + 1), 5000); return () => clearInterval(id); }, []);
  const live = Date.now() - at < 180e3 && !!doing, found = apps.filter((a) => a.found), others = apps.filter((a) => !a.found);
  const link = (a: AgentApp) => guard(async () => { await setAgent(true); await call('agentLink', a.id); setStep(a.id); await loadApps(); });
  const unlink = (a: AgentApp) => guard(async () => { await call('agentUnlink', a.id); setStep(''); await loadApps(); toast(tx`Đã gỡ khỏi ${a.name}.`); });
  const snippet = (k: 'json' | 'claudeCode') => guard(async () => { await setAgent(true); await call('copy', (await call('agentSnippet'))[k]); toast(tx('Đã chép.')); });
  const row = (a: AgentApp) => {
    const seen = seenAt(a.name), yes = a.state === 'yes' || (a.id === 'claude' && !!seen);
    return (
      <li key={a.id}><b>{a.name}</b><span className="muted">{a.state === 'old' ? tx('Cần nối lại') : seen ? tx('Đã kết nối') : yes ? tx('Đã nối, chờ app gọi') : a.found ? tx('Chưa nối') : tx('Không thấy trên máy')}</span>
        {yes && a.state === 'yes' ? <button className="link" onClick={() => unlink(a)}>{tx('Gỡ')}</button> : <button className={yes ? 'link' : ''} onClick={() => link(a)}>{yes ? tx('Cài lại') : tx`Nối ${a.name}`}</button>}</li>
    );
  };
  return (
    <div className="agent">
      <p className="hint">{tx('App AI bạn đang có (Antigravity, Claude, ChatGPT...) tự lấy câu từ đây, dịch rồi ghi thẳng vào. Không tốn API key; lượt dùng tính vào gói của app đó.')}</p>
      <ul className="agents">{found.map(row)}</ul>
      {!found.length && apps.length > 0 && <p className="hint">{tx('Không thấy app AI nào trên máy. Xem mục App khác bên dưới, hoặc dùng khung chat trên web.')}</p>}
      {step && <p className="next">{AFTER[step]}</p>}
      <div className="editor-row"><button className="primary big" disabled={!total} onClick={() => copy(ASK, tx('Đã chép câu lệnh. Dán vào app AI.'))}>{tx('Chép câu lệnh dịch')}</button>
        {total > 0 && missing === 0 && rough === 0 && <button title={tx('Coi bản dịch hiện tại là bản nháp để AI sửa cho hay hơn. Câu bạn tự sửa được giữ nguyên.')} onClick={() => { const n = redraft(); if (n) copy(POLISH_ASK, tx`Đã đánh dấu ${n} câu cần trau chuốt và chép câu lệnh. Dán vào app AI.`); }}>{tx('Trau chuốt lại cả bản')}</button>}</div>
      {!total && <p className="hint">{tx('Cần có phụ đề gốc trước: mở file, hoặc tạo từ âm thanh ở trên.')}</p>}
      {live && (missing > 0 || rough > 0) && <div className="jobcard run" role="status"><p><b>{who}</b> {phase === 'polish' && doing === tx('đang dịch') ? tx('đang trau chuốt') : doing}</p><progress value={missing > 0 ? total - missing : total - rough} max={total || 1} />
        <p className="hint">{missing > 0 ? tx`Đã dịch ${total - missing}/${total} câu${got > 0 && tx`, lần này nhận ${got} câu`}.` : tx`Đã dịch đủ, còn ${rough} câu chờ trau chuốt.`} {tx('Sửa câu nào lúc này cũng được, AI sẽ không đè lên.')}</p></div>}
      {!live && total > 0 && (missing > 0 ? missing < total : rough > 0) && <p className="hint">{missing > 0 ? tx`Còn ${missing} câu chưa dịch.` : tx`Còn ${rough} câu chưa trau chuốt.`} {tx('Nhắn cho app AI "dịch tiếp" là nó làm nốt.')}</p>}
      <Fold id="chat-web" title={tx('Dùng khung chat trên web')} open={!!chat}>
        <p className="hint">{tx('Cho ChatGPT, Gemini, Claude hay bất kỳ AI nào trên trình duyệt. Mỗi lần 100 câu: chép sang, chép câu trả lời về.')}</p>
        <ol className="steps">
          <li><button disabled={!total || !missing} onClick={() => guard(async () => { await copyBatch(true); toast(tx('Đã chép. Dán vào một đoạn chat mới.')); })}>{tx('Chép nhóm câu đầu')}</button></li>
          <li><button disabled={!chat} onClick={() => guard(async () => pasteReply(await call<string>('paste')))}>{tx('Dán câu trả lời')}</button></li>
        </ol>
        {chat && <p className="hint">{tx`Đang chờ câu trả lời cho ${chat.lines.length} câu. Bấm Dán xong, nhóm kế tiếp được chép sẵn, chỉ cần dán tiếp vào cùng đoạn chat.`}{' '}<button className="link" onClick={() => guard(async () => { await copyBatch(false); toast(tx('Đã chép lại.')); })}>{tx('Chép lại')}</button></p>}
      </Fold>
      <Fold id="app-khac" title={tx('App khác')}>
        {others.length > 0 && <ul className="agents">{others.map(row)}</ul>}
        <p className="hint">{tx('App nào hỗ trợ MCP cũng dùng được. Chép cấu hình rồi dán vào phần cài đặt MCP của app đó.')}</p>
        <div className="editor-row"><button onClick={() => snippet('json')}>{tx('Chép cấu hình MCP')}</button><button onClick={() => snippet('claudeCode')}>{tx('Chép lệnh cho Claude Code')}</button></div>
      </Fold>
      <Check label={tx('Cho app AI kết nối')} value={on} onChange={(v) => guard(() => setAgent(v))} />
      <p className="hint">{tx('App AI chỉ đọc và sửa được phụ đề đang mở, bảng nhân vật và hình trong video. Nó không xem được file khác qua đường này.')}</p>
    </div>
  );
}
