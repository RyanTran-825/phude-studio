import { useEffect, useState } from 'react';
import { create } from 'zustand';
import { get, guard, occupied, saveProject, set, task, toast, useApp } from './store';
import { flushSeries } from './cast';
import { call } from './native';

interface Info { version: string; notes: string }
const useUpdate = create<{ info: Info | null; ready: boolean }>(() => ({ info: null, ready: false }));

async function install() {
  if (occupied('cập nhật')) return;
  const go = () => guard(async () => { await flushSeries(); await call('updateInstall'); });
  const s = get();
  if (!s.dirty || (!s.src.length && !s.dst.length)) return go();
  set({ ask: { title: 'Lưu dự án trước khi cập nhật?', body: 'App sẽ đóng, cài bản mới rồi tự mở lại.', options: [{ label: 'Không lưu', run: go }, { label: 'Lưu rồi cập nhật', primary: true, run: async () => { await saveProject(); if (!get().dirty) go(); } }] } });
}
const askInstall = () => set({ ask: { title: `Đã tải xong bản ${useUpdate.getState().info?.version}`, body: 'App sẽ đóng, cài bản mới rồi tự mở lại. Bảng nhân vật, cài đặt và mô hình đã tải vẫn giữ nguyên.', options: [{ label: 'Cài và mở lại', primary: true, run: install }] } });
async function download() {
  if (!(await task('update', 'Đang tải bản mới', () => call('updateDownload')))) return;
  useUpdate.setState({ ready: true }); askInstall();
}
function offer() {
  const { info, ready } = useUpdate.getState();
  if (!info) return;
  if (ready) return askInstall();
  set({ ask: { title: `Có bản ${info.version}`, body: info.notes || 'Tải trong lúc vẫn làm việc bình thường, xong mới hỏi cài.', options: [{ label: 'Tải bản mới', primary: true, run: download }] } });
}

/** Số phiên bản ở thanh dưới cùng; đổi thành nút báo khi có bản mới. */
export function UpdateButton() {
  const { info } = useUpdate(), [version, setVersion] = useState(''), busy = useApp((s) => s.busy.update);
  useEffect(() => {
    call<string>('version').then(setVersion, () => {});
    // Tự kiểm tra thì im lặng khi lỗi mạng
    const look = () => call<Info | null>('updateCheck').then((i) => {
      if (!i || useUpdate.getState().info?.version === i.version) return;
      useUpdate.setState({ info: i, ready: false });
      toast(`Đã có bản ${i.version}.`, 'info', { label: 'Xem', run: offer });
    }, () => {});
    const a = setTimeout(look, 4000), b = setInterval(look, 6 * 3600e3);
    return () => { clearTimeout(a); clearInterval(b); };
  }, []);
  const check = () => guard(async () => { const i = await call<Info | null>('updateCheck'); if (!i) return toast('Đang dùng bản mới nhất.'); useUpdate.setState((s) => (s.info?.version === i.version ? s : { info: i, ready: false })); offer(); });
  return info ? <button className="update" disabled={!!busy} onClick={offer}>{busy ? 'Đang tải bản mới' : `Có bản ${info.version}`}</button>
    : <button className="link version" title="Kiểm tra bản mới" onClick={check}>{version && `Bản ${version}`}</button>;
}
