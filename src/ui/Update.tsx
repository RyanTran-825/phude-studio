import { getLang, tx } from '../core/i18n';
import { useEffect, useState } from 'react';
import { create } from 'zustand';
import { get, guard, occupied, saveProject, set, switchLang, task, toast, useApp } from './store';
import { flushSeries } from './cast';
import { call } from './native';

interface Info { version: string; notes: string }
const useUpdate = create<{ info: Info | null; ready: boolean }>(() => ({ info: null, ready: false }));

async function install() {
  if (occupied(tx('cập nhật'))) return;
  const go = () => guard(async () => { await flushSeries(); await call('updateInstall'); });
  const s = get();
  if (!s.dirty || (!s.src.length && !s.dst.length)) return go();
  set({ ask: { title: tx('Lưu dự án trước khi cập nhật?'), body: tx('App sẽ đóng, cài bản mới rồi tự mở lại.'), options: [{ label: tx('Không lưu'), run: go }, { label: tx('Lưu rồi cập nhật'), primary: true, run: async () => { await saveProject(); if (!get().dirty) go(); } }] } });
}
const askInstall = () => set({ ask: { title: tx`Đã tải xong bản ${useUpdate.getState().info?.version}`, body: tx('App sẽ đóng, cài bản mới rồi tự mở lại. Bảng nhân vật, cài đặt và mô hình đã tải vẫn giữ nguyên.'), options: [{ label: tx('Cài và mở lại'), primary: true, run: install }] } });
async function download() {
  if (!(await task('update', tx('Đang tải bản mới'), () => call('updateDownload')))) return;
  useUpdate.setState({ ready: true }); askInstall();
}
function offer() {
  const { info, ready } = useUpdate.getState();
  if (!info) return;
  if (ready) return askInstall();
  set({ ask: { title: tx`Có bản ${info.version}`, body: info.notes || tx('Tải trong lúc vẫn làm việc bình thường, xong mới hỏi cài.'), options: [{ label: tx('Tải bản mới'), primary: true, run: download }] } });
}

/** Tên ngôn ngữ kia, viết bằng chính ngôn ngữ đó để ai cũng nhận ra. */
export const LangButton = () => { const to = getLang() === 'vi' ? 'en' : 'vi'; return <button className="link muted" lang={to} title={to === 'en' ? 'Switch the interface to English' : 'Đổi giao diện sang tiếng Việt'} onClick={() => guard(async () => { await flushSeries(); await switchLang(to); })}>{to === 'en' ? 'English' : 'Tiếng Việt'}</button>; };

/** Số phiên bản ở thanh dưới cùng; đổi thành nút báo khi có bản mới. */
export function UpdateButton() {
  const { info } = useUpdate(), [version, setVersion] = useState(''), busy = useApp((s) => s.busy.update);
  useEffect(() => {
    call<string>('version').then(setVersion, () => {});
    // Tự kiểm tra thì im lặng khi lỗi mạng
    const look = () => call<Info | null>('updateCheck').then((i) => {
      if (!i || useUpdate.getState().info?.version === i.version) return;
      useUpdate.setState({ info: i, ready: false });
      toast(tx`Đã có bản ${i.version}.`, 'info', { label: tx('Xem'), run: offer });
    }, () => {});
    const a = setTimeout(look, 4000), b = setInterval(look, 6 * 3600e3);
    return () => { clearTimeout(a); clearInterval(b); };
  }, []);
  const check = () => guard(async () => { const i = await call<Info | null>('updateCheck'); if (!i) return toast(tx('Đang dùng bản mới nhất.')); useUpdate.setState((s) => (s.info?.version === i.version ? s : { info: i, ready: false })); offer(); });
  return info ? <button className="update" disabled={!!busy} onClick={offer}>{busy ? tx('Đang tải bản mới') : tx`Có bản ${info.version}`}</button>
    : <button className="link version" title={tx('Kiểm tra bản mới')} onClick={check}>{version && tx`Bản ${version}`}</button>;
}
