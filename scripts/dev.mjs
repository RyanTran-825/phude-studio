// Chạy app khi đang sửa code: giao diện tải lại nóng, sửa trong electron/ thì tự mở lại app.
import { createServer } from 'vite';
import { spawn } from 'node:child_process';
import { watch } from 'node:fs';
import electron from 'electron';
import { buildElectron } from './build-electron.mjs';

const server = await createServer();
await server.listen();
const url = server.resolvedUrls.local[0];
let app, restarting = false, timer;

function open() {
  app = spawn(electron, ['.'], { stdio: 'inherit', env: { ...process.env, VITE_DEV_SERVER_URL: url } });
  app.on('close', () => {
    if (restarting) { restarting = false; open(); } else server.close().finally(() => process.exit());
  });
}
await buildElectron();
open();

watch('electron', { recursive: true }, () => {
  clearTimeout(timer);
  timer = setTimeout(async () => {
    try { await buildElectron(); } catch { return; } // lỗi cú pháp: esbuild đã in ra, chờ lần lưu sau
    if (restarting) return;
    console.log('Phần nền vừa đổi, đang mở lại app...');
    restarting = true;
    app.kill();
  }, 400);
});
