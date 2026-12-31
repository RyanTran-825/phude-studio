import { tx } from '../core/i18n';
import { useEffect, useState } from 'react';
import { edit, endGesture, finish, get, guard, set, task, toast, useApp } from './store';
import { cuesFromWords, Word } from '../core/words';
import { call, on } from './native';
import { Fold } from './bits';
import { JobCard } from './Jobs';

type Engine = 'parakeet' | 'viet' | 'qwen';
/** Parakeet: mạnh nhất cho tiếng Anh và các tiếng châu Âu, cho giờ từng từ. Viet: riêng tiếng Việt. Qwen: các tiếng châu Á. */
export const ASR_LANGS: [string, string, Engine][] = [
  ['English', tx('Tiếng Anh'), 'parakeet'], ['Vietnamese', tx('Tiếng Việt'), 'viet'], ['Chinese', tx('Tiếng Trung'), 'qwen'], ['Cantonese', tx('Tiếng Quảng Đông'), 'qwen'], ['Japanese', tx('Tiếng Nhật'), 'qwen'], ['Korean', tx('Tiếng Hàn'), 'qwen'],
  ['Thai', tx('Tiếng Thái'), 'qwen'], ['Indonesian', tx('Tiếng Indonesia'), 'qwen'], ['French', tx('Tiếng Pháp'), 'parakeet'], ['German', tx('Tiếng Đức'), 'parakeet'], ['Spanish', tx('Tiếng Tây Ban Nha'), 'parakeet'], ['Italian', tx('Tiếng Ý'), 'parakeet'],
  ['Portuguese', tx('Tiếng Bồ Đào Nha'), 'parakeet'], ['Russian', tx('Tiếng Nga'), 'parakeet'], ['Dutch', tx('Tiếng Hà Lan'), 'parakeet'], ['Polish', tx('Tiếng Ba Lan'), 'parakeet'], ['Swedish', tx('Tiếng Thụy Điển'), 'parakeet'], ['Ukrainian', tx('Tiếng Ukraina'), 'parakeet'],
  ['Turkish', tx('Tiếng Thổ Nhĩ Kỳ'), 'qwen'], ['Hindi', tx('Tiếng Hindi'), 'qwen'], ['Arabic', tx('Tiếng Ả Rập'), 'qwen'],
];
export interface AsrInfo { installed: boolean; root: string; zip: number; need: number; disk: number; free: number; ram: number }
export const gb = (mb: number) => (mb >= 1000 ? `${(mb / 1000).toFixed(1).replace('.', ',')} GB` : `${mb} MB`);
const saved = (k: string, d: string) => { try { return localStorage.getItem(k) ?? d; } catch { return d; } };
const save = (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* bỏ qua */ } };

async function listen(langName: string, engine: Engine, careful: boolean) {
  const v = get().video;
  if (!v) return;
  const parts: Word[][] = [];
  let at = 0, started = false;
  const show = () => {
    const s = get(), src = cuesFromWords(parts.flat(), s.fit);
    if (!src.length) return;
    edit({ src, dst: started ? s.dst : [], parts: [], style: started ? s.style : { ...s.style, show: 'src' } }, 'asr');
    started = true;
  };
  const off = on('heard', (i: number, w: Word[]) => { parts[i] = w; if (Date.now() - at > 1500) { show(); at = Date.now(); } });
  const ok = await task('asr', tx('Đang chuẩn bị'), async () => { await call('asr', { video: v.path, duration: v.duration, engine, careful, langName }); return true; });
  off(); if (parts.length) show(); endGesture();
  if (!ok) return;
  const n = get().src.length, q = get().src.filter((c) => c.unsure).length;
  if (!parts.flat().length) return finish('asr', false, tx('Không nghe thấy lời thoại nào trong video này.'));
  const text = tx`Đã tạo ${n} câu phụ đề.${q ? tx` ${q} câu có chỗ nghe chưa rõ, đánh dấu "nghe lại" trong danh sách.` : ''}`;
  finish('asr', true, text); toast(text);
}

export function AsrGroup() {
  const [lang, setLang] = useState(() => saved('asrLang', 'English')), [mode, setMode] = useState(() => saved('asrMode', 'careful'));
  const [info, setInfo] = useState<AsrInfo | null>(null);
  const video = useApp((s) => s.video), has = useApp((s) => s.src.length > 0), busy = useApp((s) => s.busy.asr);
  const engine = (ASR_LANGS.find((l) => l[0] === lang) ?? ASR_LANGS[0])[2];
  const careful = lang === 'English' && mode === 'careful';
  const refresh = () => call<AsrInfo>('asrInfo', engine, careful).then(setInfo, () => {});
  useEffect(() => { refresh(); }, [engine, careful, !!busy]);
  const go = () => (has ? set({ ask: { title: tx('Thay phụ đề gốc đang có?'), body: tx('Phụ đề gốc và bản dịch hiện tại sẽ được thay bằng bản nghe từ video. Có thể hoàn tác.'), options: [{ label: tx('Nghe và thay'), primary: true, run: () => listen(lang, engine, careful) }] } }) : listen(lang, engine, careful));
  return (
    <Fold key={String(has)} id={has ? 'asr' : 'asr-moi'} title={tx('Tạo phụ đề gốc từ âm thanh')} className="group" open={!has || !!busy}>
      <p className="hint">{tx('Dùng khi video không có file phụ đề. Máy tự nghe lời thoại, chép thành câu và canh giờ. Chạy ngay trên máy bạn, không gửi âm thanh đi đâu.')}</p>
      <label className="field">{tx('Tiếng nói trong video')}<select value={lang} disabled={!!busy} onChange={(e) => { setLang(e.target.value); save('asrLang', e.target.value); }}>{ASR_LANGS.map((l) => <option key={l[0]} value={l[0]}>{l[1]}</option>)}</select></label>
      {lang === 'English' && <label className="field">{tx('Cách nghe')}<select value={mode} disabled={!!busy} onChange={(e) => { setMode(e.target.value); save('asrMode', e.target.value); }}><option value="careful">{tx('Kỹ nhất, nghe hai lượt')}</option><option value="fast">{tx('Nhanh, một lượt')}</option></select></label>}
      {careful && info && info.ram < 7.5 && <p className="warn">{tx`Máy có ${info.ram.toFixed(0)} GB RAM, nghe kỹ cần khoảng 4 GB trống. Nếu bị dừng giữa chừng, chọn cách Nhanh.`}</p>}
      {info && !busy && (info.installed
        ? <p className="hint">{tx`Mô hình đã sẵn sàng (${gb(info.disk)}).`}{' '}<button className="link" onClick={() => guard(async () => { await call('asrRemove', engine, careful); refresh(); })}>{tx('Xóa khỏi máy')}</button></p>
        : <p className={info.free < info.need + 300 ? 'warn' : 'hint'}>{tx`Lần đầu cần tải mô hình ${gb(info.zip)}, lưu tại ${info.root} (ổ này còn ${(info.free / 1024).toFixed(0)} GB).`}{' '}<button className="link" onClick={() => guard(async () => { await call('asrFolder'); refresh(); })}>{tx('Đổi chỗ lưu')}</button></p>)}
      <button className="primary" disabled={!video?.acodec || !!busy} onClick={go}>{info && !info.installed ? tx('Tải mô hình và nghe') : tx('Nghe và tạo phụ đề')}</button>
      {!video ? <p className="hint">{tx('Mở video trước.')}</p> : !video.acodec && <p className="hint">{tx('Video này không có tiếng.')}</p>}
      <JobCard job="asr" start={tx('Đang chuẩn bị')} />
    </Fold>
  );
}
