import { tr, tx } from '../core/i18n';
import { useEffect, useMemo, useRef, useState } from 'react';
import { at, isHuman, LAST, nextStep, Step, STEP } from '../core/flow';
import type { Encoder } from '../../electron/export';
import type { Found } from '../core/folder';
import { addVideos, approve, clearFlow, dropSounds, gates, openItem, removeItem, retry, runFlow, setup, stage, stopFlow, useFlow } from './flow';
import { ASR_LANGS } from './Asr';
import { Check, Fold, Group, Icon, Seg } from './bits';
import { ENC } from './burn';
import { useCast } from './cast';
import { openCast } from './CastDialog';
import { DinoProgress } from './Dino';
import { call } from './native';
import { LANGS } from './Panels';
import { guard, toast } from './store';

const STEPS: [Step, string][] = [[1, tx('Lấy phụ đề gốc')], [2, tx('Duyệt phụ đề gốc')], [3, tx('Nhận diện')], [4, tx('Duyệt xưng hô')], [5, tx('Dịch')], [6, tx('Duyệt bản dịch')], [7, tx('Xuất video')]];
const GUIDE: Partial<Record<Step, string>> = {
  2: tx('Mở từng tập để sửa chữ và giờ của phụ đề gốc. Duyệt hết thì app tự làm bước kế tiếp.'),
  4: tx('Xem bảng nhân vật và xưng hô, rồi lướt tên người nói trong từng tập. Sửa ở đây thì cả loạt dịch đúng theo.'),
  6: tx('Lướt lại bản dịch từng tập. Duyệt hết thì app xuất video cho cả loạt.'),
};

export function FlowDialog() {
  const s = useFlow(), { items, running } = s, st = stage(s), g = gates(s), all = useCast((x) => x.all);
  const dlg = useRef<HTMLDialogElement>(null), [hasKey, setHasKey] = useState(true), [encoders, setEncoders] = useState<Encoder[]>(['cpu']);
  useEffect(() => { dlg.current?.showModal(); call('hasKey').then(setHasKey, () => {}); call<Encoder[]>('encoders').then(setEncoders, () => {}); }, []);
  const close = () => { if (!running) useFlow.setState({ open: false }); };
  const pick = (k: 'saveDir' | 'outDir', title: string) => guard(async () => { const d = await call<string | null>('pickDir', title); if (d) setup({ [k]: d }); });
  const folder = () => guard(async () => { const r = await call<{ list: Found[] } | null>('scanFolder', null, s.lang, s.to); if (!r) return; if (!r.list.length) return toast(tx('Không thấy video nào trong thư mục này.'), 'error'); await addVideos(r.list.map((f) => f.path)); });
  const files = () => guard(async () => addVideos(await call<string[]>('pickMany', 'video')));
  const needKey = !hasKey && ((s.engine === 'gemini' && (st ?? 1) <= STEP.translate) || (s.cast && (st ?? 1) <= STEP.cast)), ready = items.length > 0 && !!s.saveDir && !!s.outDir && !needKey;
  const human = st != null && isHuman(st), waiting = st ? at(items, st, g).length : 0, finished = items.length > 0 && st == null, began = items.some((i) => i.done > 0);
  const gate = (n: number, label: string) => <Check label={label} value={s.pause.includes(n)} onChange={(v) => setup({ pause: v ? [...s.pause, n].sort() : s.pause.filter((x) => x !== n) })} />;
  const engine = (v: typeof s.engine) => setup({ engine: v, cast: v === 'google' ? false : s.cast || hasKey });
  const why = !items.length ? tx('Thêm video để bắt đầu.') : !s.saveDir ? tx('Chọn nơi lưu dự án.') : !s.outDir ? tx('Chọn nơi lưu video xuất ra.') : needKey ? tx('Chưa có API key Gemini. Nhập trong thẻ Dịch trước.') : '';

  return (
    <dialog ref={dlg} className="export batch flow" onCancel={(e) => { e.preventDefault(); close(); }}>
      <header><h2>{tx('Làm nhiều tập')}</h2><button className="icon" aria-label={tx('Đóng')} disabled={running} onClick={close}><Icon n="x" /></button></header>
      <ol className="flow-steps">{STEPS.map(([n, label]) => {
        const off = (isHuman(n) && !s.pause.includes(n)) || ((n === 3 || n === 4) && !s.cast);
        return <li key={n} className={off ? 'off' : finished || (st != null && n < st) ? 'past' : n === st ? 'here' : ''} aria-current={n === st ? 'step' : undefined}>{label}</li>;
      })}</ol>
      {running ? (
        <div className="working"><p><b>{items.find((i) => i.path === s.now)?.name}</b></p><p>{tr(s.label)} {s.p != null && `${Math.floor(s.p * 100)}%`}</p><DinoProgress p={s.p} size={44} />
          <p className="hint">{tx('Cứ dùng việc khác. Tới bước cần bạn duyệt, app sẽ kêu chuông và hiện thông báo.')}</p>
          <button onClick={stopFlow}>{tx('Dừng')}</button></div>
      ) : <div className="batch-setup">
        {human && <div className="flow-ask"><p><b>{STEPS[st - 1][1]}</b> {tx`còn ${waiting} tập`}</p><p className="hint">{GUIDE[st]}</p>
          <div className="editor-row">
            {st === STEP.checkCast && <button onClick={() => { useFlow.setState({ open: false }); openCast(); }}>{tx('Mở bảng nhân vật')}</button>}
            {st === STEP.checkSource && <button onClick={() => guard(async () => { const n = await dropSounds(); toast(n ? tx`Đã xóa ${n} dòng tiếng động ở các tập đang chờ duyệt.` : tx('Không có dòng tiếng động nào.')); })}>{tx('Xóa tiếng động ở mọi tập')}</button>}
          </div></div>}
        {s.agent && <p className="flow-ask">{tx('Đang chờ app AI dịch. Chép câu lệnh ở thẻ Dịch rồi dán vào app AI; xong một tập, app tự mở tập kế.')}</p>}
        <Fold key={began ? 'dang' : 'moi'} id={began ? 'loat-dang-lam' : 'loat-cai-dat'} title={tx('Cài đặt')} open={!began} note={[s.engine === 'google' ? tx('Google Dịch') : s.engine === 'gemini' ? 'Gemini AI' : tx('App AI của bạn'), s.mode === 'soft' ? tx('phụ đề bật tắt được') : tx('phụ đề in lên hình')].join(', ')}>
          <Group title={tx('Video và nơi lưu')}>
            <div className="editor-row"><button className={items.length ? '' : 'primary'} onClick={files}>{tx('Thêm video')}</button><button onClick={folder}>{tx('Thêm cả thư mục')}</button></div>
            <div className="editor-row"><button onClick={() => pick('saveDir', tx('Chọn nơi lưu dự án .phude'))}>{tx('Nơi lưu dự án')}</button><span className="muted path">{s.saveDir || tx('Chưa chọn')}</span></div>
            <div className="editor-row"><button onClick={() => pick('outDir', tx('Chọn nơi lưu video xuất ra'))}>{tx('Nơi lưu video xuất')}</button><span className="muted path">{s.outDir || tx('Chưa chọn')}</span></div>
          </Group>
          <Group title={tx('Phụ đề gốc')} hint={tx('Ưu tiên phụ đề có sẵn trong video (MKV), rồi tới file .srt cùng tên, không có mới nghe từ âm thanh.')}>
            <label className="field">{tx('Tiếng nói trong video')}<select value={s.lang} onChange={(e) => setup({ lang: e.target.value })}>{ASR_LANGS.map((l) => <option key={l[0]} value={l[0]}>{l[1]}</option>)}</select></label>
            <Check label={tx('Bỏ luôn các dòng chỉ tả tiếng động')} value={s.dropSound} onChange={(v) => setup({ dropSound: v })} />
          </Group>
          <Group title={tx('Nhận diện và dịch')}>
            <Seg label={tx('Dịch bằng')} value={s.engine} onChange={engine} options={[['google', tx('Google Dịch')], ['gemini', 'Gemini AI'], ['agent', tx('App AI của bạn')]]} />
            <label className="field">{tx('Dịch sang')}<select value={s.to} onChange={(e) => setup({ to: e.target.value })}>{LANGS.map((l) => <option key={l[0]} value={l[0]}>{tr(l[1])}</option>)}</select></label>
            {s.engine !== 'google' && <>
              <Check label={tx('Nhận diện người nói bằng Gemini trước khi dịch')} value={s.cast} onChange={(v) => setup({ cast: v })} />
              {s.cast && <Check label={tx('Cho AI xem hình và nghe tiếng để biết ai đang nói')} value={s.media} onChange={(v) => setup({ media: v })} />}
              <label className="field">{tx('Bảng nhân vật và xưng hô')}<select value={s.series} onChange={(e) => setup({ series: e.target.value })}><option value="auto">{tx('Tự chọn theo tên phim, chưa có thì tạo mới')}</option>{all.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></label>
              <label className="field">{tx('Dặn thêm cho AI, dùng cho mọi tập')}<textarea rows={2} value={s.note} onChange={(e) => setup({ note: e.target.value })} /></label>
              <p className="hint">{tx('Văn phong và lượt trau chuốt lấy theo thẻ Dịch.')}</p></>}
            {needKey && <p className="warn">{tx('Chưa có API key Gemini. Nhập trong thẻ Dịch trước.')}</p>}
          </Group>
          <Group title={tx('Dừng lại để tôi duyệt')} hint={tx('Bỏ chọn bước nào thì app tự đi qua bước đó.')}>
            {gate(STEP.checkSource, tx('Sau khi lấy phụ đề gốc'))}{s.cast && gate(STEP.checkCast, tx('Sau khi nhận diện nhân vật, xưng hô'))}{gate(STEP.checkDst, tx('Sau khi dịch, trước khi xuất video'))}
          </Group>
          <Group title={tx('Xuất video')}>
            <Seg label={tx('Phụ đề')} value={s.mode} onChange={(v) => setup({ mode: v })} options={[['burn', tx('In lên hình')], ['soft', tx('Bật tắt được')]]} />
            <p className="hint">{s.mode === 'soft' ? tx('File MKV, hình giữ nguyên từng bit, xuất rất nhanh. Người xem tự bật phụ đề trong trình phát.') : tx('Chữ in đúng như khung xem trước của từng tập, mở ở đâu cũng thấy. Phải nén lại hình nên lâu hơn nhiều.')}</p>
            {s.mode === 'burn' && <Seg label={tx('Loại file')} value={s.box} onChange={(v) => setup({ box: v })} options={[['mkv', 'MKV'], ['mp4', 'MP4']]} />}
            {s.mode === 'burn' && <div className="two"><label className="field">{tx('Chất lượng')}<select value={s.crf} onChange={(e) => setup({ crf: e.target.value })}><option value="16">{tx('Ngang bản gốc')}</option><option value="20">{tx('Cao')}</option><option value="24">{tx('File nhẹ')}</option></select></label>
              <label className="field">{tx('Nén bằng')}<select value={s.encoder} onChange={(e) => setup({ encoder: e.target.value })}>{encoders.map((e) => <option key={e} value={e}>{ENC[e]}</option>)}</select></label></div>}
          </Group>
          <Seg label={tx('Mức dùng máy')} value={s.gentle ? 'gentle' : 'full'} onChange={(v) => setup({ gentle: v === 'gentle' })} options={[['gentle', tx('Vừa làm vừa dùng máy')], ['full', tx('Chạy hết sức')]]} />
        </Fold>
      </div>}
      {items.length > 0 && <ul className="batch-list">{items.map((i) => {
        const n = nextStep(i, g), turn = human && n === st && !i.bad;
        return (
          <li key={i.path} className={i.bad ? 'bad' : i.path === s.now ? 'run' : n == null ? 'ok' : ''}>
            <span className="nm" title={i.path}>{i.name}</span>
            <span className="mark">{i.bad ? tx('Lỗi') : n == null ? tx('Xong') : i.path === s.now ? tx('Đang làm') : turn ? tx('Chờ duyệt') : ''}</span>
            {!running && <span className="acts">
              {i.bad ? <button className="link" onClick={() => retry(i.path)}>{tx('Thử lại')}</button> : i.file && <button className={turn ? '' : 'link'} onClick={() => guard(() => openItem(i.path))}>{turn ? tx('Mở duyệt') : tx('Mở')}</button>}
              {i.out && <button className="link" onClick={() => call('reveal', i.out)}>{tx('Mở thư mục')}</button>}
              <button className="icon" title={tx('Bỏ khỏi danh sách, file vẫn còn')} onClick={() => removeItem(i.path)}><Icon n="x" /></button></span>}
            <small>{i.bad ?? i.note}</small>
          </li>);
      })}</ul>}
      {!running && <footer>
        {items.length > 0 && <button className="link" onClick={clearFlow}>{tx('Xóa danh sách')}</button>}<span className="muted">{why || tx`${items.filter((i) => i.done >= LAST).length}/${items.length} tập đã xuất`}</span><span className="grow" />
        {human ? <button className="primary" disabled={!ready} onClick={() => guard(() => approve())}>{tx('Duyệt hết, làm tiếp')}</button>
          : !finished && <button className="primary" disabled={!ready} onClick={() => guard(runFlow)}>{began ? tx('Làm tiếp') : tx`Bắt đầu ${items.length} tập`}</button>}
      </footer>}
    </dialog>
  );
}

/** Dải nhỏ trên cùng khi đang mở một tập của loạt để duyệt. */
export function FlowBar() {
  const s = useFlow(), st = stage(s), g = gates(s), i = s.items.find((x) => x.path === (s.review ?? s.agent));
  const wait = useMemo(() => (st ? at(s.items, st, g) : []), [s.items, st]);
  if (!i || s.open) return null;
  const mine = st != null && isHuman(st) && wait.some((x) => x.path === i.path), k = s.items.indexOf(i);
  return (
    <div className="flowbar" role="status">
      <b>{s.agent ? tx('App AI đang dịch') : st ? STEPS[st - 1][1] : tx('Nhiều tập')}</b><span className="nm">{tx`Tập ${k + 1}/${s.items.length}: ${i.name}`}</span>
      {mine && <button className="primary" onClick={() => guard(() => approve(i.path))}>{wait.length > 1 ? tx('Duyệt xong, sang tập kế') : tx('Duyệt xong, làm bước tiếp')}</button>}
      <button onClick={() => useFlow.setState({ open: true })}>{tx('Danh sách tập')}</button>
      {!s.agent && <button className="icon" aria-label={tx('Ẩn')} title={tx('Ẩn')} onClick={() => useFlow.setState({ review: null })}><Icon n="x" /></button>}
    </div>
  );
}
