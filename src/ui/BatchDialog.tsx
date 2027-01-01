import { getLang, tr, tx } from '../core/i18n';
import { useEffect, useRef, useState } from 'react';
import { guard, openProject, toast, useApp } from './store';
import { patchRow, Row, runBatch, stopBatch, useBatch } from './batch';
import { call } from './native';
import type { Found } from '../core/folder';
import { Check, Group, Icon, Seg } from './bits';
import { DinoProgress } from './Dino';
import { useCast } from './cast';
import { styleOf } from './translate';
import { ASR_LANGS, AsrInfo, gb } from './Asr';
import { keep, LANGS, pref } from './Panels';

const MARK: Record<Row['state'], string> = { wait: '', run: tx('Đang làm'), ok: tx('Xong'), part: tx('Gần xong'), bad: tx('Lỗi') };

export function BatchDialog() {
  const { rows, running, label, p, began, summary } = useBatch();
  const dirty = useApp((s) => s.dirty), otherJob = useApp((s) => Object.keys(s.busy).some((k) => ['asr', 'translate', 'export'].includes(k)));
  const dlg = useRef<HTMLDialogElement>(null), [folder, setFolder] = useState(''), [free, setFree] = useState(0), [, tick] = useState(0);
  const [lang, setLang] = useState(() => pref('asrLang', 'English')), [mode, setMode] = useState(() => pref('asrMode', 'careful'));
  const [engine, setEngine] = useState(() => (pref('engine', 'google') === 'google' ? 'google' : 'gemini')), [to, setTo] = useState(() => pref('to', 'vi')), [note, setNote] = useState(() => pref('note', ''));
  const [output, setOutput] = useState<'srt' | 'video'>(() => pref('batchOut', 'srt') as 'srt'), [speed, setSpeed] = useState<'gentle' | 'full'>(() => pref('batchSpeed', 'gentle') as 'gentle');
  const [series, setSeries] = useState('auto'), [media, setMedia] = useState(() => pref('castMedia', '1') === '1'), all = useCast((s) => s.all);
  const [hasKey, setHasKey] = useState(true), [info, setInfo] = useState<AsrInfo | null>(null);
  const eng = (ASR_LANGS.find((l) => l[0] === lang) ?? ASR_LANGS[0])[2], careful = lang === 'English' && mode === 'careful';
  useEffect(() => { dlg.current?.showModal(); call('hasKey').then(setHasKey, () => {}); }, []);
  useEffect(() => { if (!running) call<AsrInfo>('asrInfo', eng, careful).then(setInfo, () => {}); }, [eng, careful, running]);
  useEffect(() => { if (!running) return; const id = setInterval(() => tick((n) => n + 1), 5000); return () => clearInterval(id); }, [running]);

  const scan = (dir: string | null) => guard(async () => {
    const r = await call<{ dir: string; free: number; list: Found[] } | null>('scanFolder', dir, lang, to);
    if (!r) return;
    setFolder(r.dir); setFree(r.free);
    if (!r.list.length) toast(tx('Không thấy video nào trong thư mục này.'), 'error');
    useBatch.setState({ summary: '', rows: r.list.map((f) => ({ ...f, on: !f.done, state: 'wait', unsure: 0, note: f.done && !f.project ? tx('Đã có phụ đề dịch') : f.done ? tx('Đã làm xong lần trước') : f.project ? tx('Làm tiếp từ lần trước') : f.srt ? tx('Có sẵn file .srt') : '' })) });
  });
  useEffect(() => { if (folder && !running) scan(folder); }, [lang, to]);

  const on = rows.filter((r) => r.on), todo = on.filter((r) => r.state !== 'ok'), over = on.filter((r) => r.state !== 'wait' && r.state !== 'run').length;
  const size = todo.reduce((n, r) => n + r.size, 0) / 1048576, full = output === 'video' && size + 500 > free;
  const each = over ? (Date.now() - began) / over : 0, remain = each * (on.length - over);
  const go = () => {
    for (const [k, v] of Object.entries({ asrLang: lang, asrMode: mode, ...(pref('engine', '') === 'agent' ? {} : { engine }), to, note, batchOut: output, batchSpeed: speed, castMedia: media ? '1' : '0' })) keep(k, v);
    const l = LANGS.find((x) => x[0] === to)!;
    runBatch({ asr: { langName: lang, engine: eng, careful }, tr: { engine, from: 'auto', to, toName: l[1], model: pref('model', 'gemini-3.7-flash'), note, ...styleOf() }, lang3: l[2], series, media, output, gentle: speed === 'gentle' });
  };
  const close = () => { if (!running) useBatch.setState({ open: false }); };
  const review = (r: Row) => { if (dirty) return toast(tx('Lưu dự án đang mở trước khi mở tập này.'), 'error'); useBatch.setState({ open: false }); openProject(r.path.replace(/\.\w+$/, '') + '.phude'); };

  return (
    <dialog ref={dlg} className="export batch" onCancel={(e) => { e.preventDefault(); close(); }}>
      <header><h2>{tx('Làm phụ đề cả thư mục')}</h2><button className="icon" aria-label={tx('Đóng')} disabled={running} onClick={close}><Icon n="x" /></button></header>
      {running ? (
        <div className="working"><p><b>Video {Math.min(over + 1, on.length)}/{on.length}</b> {label} {p != null && `${Math.floor(p * 100)}%`}</p><DinoProgress p={p} size={44} />
          <p className="hint">{tx`${over ? tx`Còn khoảng ${remain > 5400e3 ? tx`${(remain / 3600e3).toFixed(1).replace('.', getLang() === 'vi' ? ',' : '.')} giờ` : tx`${Math.max(1, Math.round(remain / 60e3))} phút`}. ` : ''}Cứ để app chạy và dùng việc khác. Máy không tự ngủ trong lúc này, nhưng gập máy thì vẫn dừng.`}</p>
          <button onClick={stopBatch}>{tx('Dừng')}</button></div>
      ) : <div className="batch-setup">
        <Group title={tx('Thư mục video')}><div className="editor-row"><button className={rows.length ? '' : 'primary'} onClick={() => scan(null)}>{folder ? tx('Chọn thư mục khác') : tx('Chọn thư mục')}</button>{folder && <span className="muted path">{folder}</span>}</div></Group>
        {rows.length > 0 && <>
          <Group title={tx('Nghe và dịch')} hint={tx('Tập nào có file .srt cùng tên hoặc phụ đề bên trong video thì dùng luôn, không có mới nghe từ âm thanh.')}>
            <div className="two">
              <label className="field">{tx('Tiếng nói trong video')}<select value={lang} onChange={(e) => setLang(e.target.value)}>{ASR_LANGS.map((l) => <option key={l[0]} value={l[0]}>{l[1]}</option>)}</select></label>
              {lang === 'English' && <label className="field">{tx('Cách nghe')}<select value={mode} onChange={(e) => setMode(e.target.value)}><option value="careful">{tx('Kỹ nhất, nghe hai lượt')}</option><option value="fast">{tx('Nhanh, một lượt')}</option></select></label>}
              <label className="field">{tx('Dịch bằng')}<select value={engine} onChange={(e) => setEngine(e.target.value)}><option value="google">{tx('Google Dịch')}</option><option value="gemini">Gemini AI</option></select></label>
              <label className="field">{tx('Dịch sang')}<select value={to} onChange={(e) => setTo(e.target.value)}>{LANGS.map((l) => <option key={l[0]} value={l[0]}>{tr(l[1])}</option>)}</select></label>
            </div>
            {engine === 'gemini' && <label className="field">{tx('Dặn thêm cho AI, dùng cho mọi tập')}<textarea rows={2} placeholder={tx('Tên nhân vật, cách xưng hô')} value={note} onChange={(e) => setNote(e.target.value)} /></label>}
            {engine === 'gemini' && <>
              <p className="hint">{tx('Văn phong, lượt trau chuốt và cách xử lý khi Gemini bận lấy theo thẻ Dịch. Chạy qua đêm thì nên chọn chờ đúng model.')}</p>
              <label className="field">{tx('Bảng nhân vật và xưng hô')}<select value={series} onChange={(e) => setSeries(e.target.value)}><option value="auto">{tx('Tự chọn theo tên phim, chưa có thì tạo mới')}</option>{all.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}<option value="none">{tx('Không dùng')}</option></select></label>
              {series !== 'none' && <><Check label={tx('Cho AI xem hình và nghe tiếng để biết ai đang nói')} value={media} onChange={setMedia} />
                <p className="hint">{tx`${media ? tx('App gửi bản video thu nhỏ kèm tiếng tới Gemini bằng key của bạn. ') : ''}Phim mới thì nên chạy một tập trước, sửa bảng cho đúng, rồi mới chạy các tập còn lại.`}</p></>}
            </>}
            {engine === 'gemini' && !hasKey && <p className="warn">{tx('Chưa có API key Gemini. Nhập trong thẻ Dịch trước.')}</p>}
            {info && !info.installed && <p className={info.free < info.need + 300 ? 'warn' : 'hint'}>{tx`Nếu có tập phải nghe, app tải mô hình ${gb(info.zip)} một lần (ổ chứa còn ${(info.free / 1024).toFixed(0)} GB).`}</p>}
            {careful && info && info.ram < 7.5 && <p className="warn">{tx`Máy có ${info.ram.toFixed(0)} GB RAM. Nghe kỹ cần khoảng 4 GB trống nên máy sẽ ì, hãy chọn cách Nhanh.`}</p>}
          </Group>
          <Group title={tx('Khi máy đang chạy')}><Seg label={tx('Mức dùng máy')} value={speed} onChange={setSpeed} options={[['gentle', tx('Vừa làm vừa dùng máy')], ['full', tx('Chạy hết sức')]]} />
            <p className="hint">{speed === 'gentle' ? tx('Chỉ dùng phần CPU đang rảnh và ít luồng hơn. Lâu hơn, bù lại máy ít bị ì.') : tx('Nhanh nhất, máy sẽ nóng và ì. Hợp để chạy qua đêm.')}</p></Group>
          <Group title={tx('Kết quả')}><Seg label={tx('Kết quả')} value={output} onChange={setOutput} options={[['srt', tx('File phụ đề cạnh video')], ['video', tx('Thêm video kèm phụ đề')]]} />
            <p className="hint">{tx`${output === 'srt' ? tx('Trình phát như VLC tự nhận phụ đề khi file nằm cạnh video.') : tx`Tạo thêm bản MKV có phụ đề bật tắt được, hình giữ nguyên. Cần khoảng ${gb(Math.round(size))}, ổ còn ${gb(free)}.`} Video gốc không bị đổi. Mỗi tập còn có file .phude để mở lại và sửa.`}</p>
            {full && <p className="warn">{tx('Ổ đĩa không đủ chỗ cho video mới.')}</p>}</Group>
        </>}
      </div>}
      {rows.length > 0 && <ul className="batch-list">{rows.map((r) => (
        <li key={r.path} className={r.state}>
          <Check label={r.rel} value={r.on} onChange={(v) => !running && patchRow(r.path, { on: v, ...(v ? { state: r.state === 'ok' ? 'ok' : 'wait' } : {}) })} />
          <span className="mark">{MARK[r.state]}</span>
          {!running && r.project && <button className="link" onClick={() => review(r)}>{tx('Mở để xem lại')}</button>}
          {r.note && <small>{r.note}</small>}
        </li>))}</ul>}
      {!running && rows.length > 0 && <footer>
        <span className="muted">{summary || tx`Đã chọn ${todo.length}/${rows.length} video`}</span><span className="grow" />
        <button className="primary" disabled={!todo.length || full || otherJob || (engine === 'gemini' && !hasKey)} onClick={go}>{tx`Bắt đầu ${todo.length} video`}</button>
      </footer>}
    </dialog>
  );
}
