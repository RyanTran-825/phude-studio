// Chạy giao diện có tải lại nóng, rồi mở cửa sổ Electron trỏ vào đó.
import { createServer } from 'vite';
import { spawn } from 'node:child_process';
import electron from 'electron';
import './build-electron.mjs';
const server = await createServer();
await server.listen();
const url = server.resolvedUrls.local[0];
spawn(electron, ['.'], { stdio: 'inherit', env: { ...process.env, VITE_DEV_SERVER_URL: url } }).on('close', () => server.close().then(() => process.exit()));
