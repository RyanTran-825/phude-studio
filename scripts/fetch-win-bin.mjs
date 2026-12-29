// Lấy ffmpeg.exe và ffprobe.exe bản Windows vào build/bin để đóng gói (chạy được từ Windows, Linux, macOS).
import fs from 'node:fs'; import path from 'node:path'; import zlib from 'node:zlib'; import { execFileSync } from 'node:child_process';
const dir = 'build/bin';
fs.mkdirSync(dir, { recursive: true });
const TAG = 'b6.1.1';
if (!fs.existsSync(`${dir}/ffmpeg.exe`)) {
  console.log('Tải ffmpeg.exe...');
  const url = `https://github.com/eugeneware/ffmpeg-static/releases/download/${TAG}/ffmpeg-win32-x64.gz`;
  execFileSync('curl', ['-fL', '--retry', '3', '-s', '-o', `${dir}/ffmpeg.gz`, url], { stdio: 'inherit' });
  fs.writeFileSync(`${dir}/ffmpeg.exe`, zlib.gunzipSync(fs.readFileSync(`${dir}/ffmpeg.gz`)));
  fs.rmSync(`${dir}/ffmpeg.gz`);
}
if (!fs.existsSync(`${dir}/ffprobe.exe`)) {
  console.log('Tải ffprobe.exe...');
  const tgz = execFileSync('npm', ['pack', '@ffprobe-installer/win32-x64@5.1.0', '--silent', '--pack-destination', dir], { shell: process.platform === 'win32' }).toString().trim();
  execFileSync('tar', ['-xzf', tgz, 'package/ffprobe.exe'], { cwd: dir });
  fs.renameSync(path.join(dir, 'package/ffprobe.exe'), `${dir}/ffprobe.exe`);
  fs.rmSync(path.join(dir, 'package'), { recursive: true }); fs.rmSync(path.join(dir, tgz));
}
// Bộ nghe tiếng nói (sherpa-onnx) bản Windows
if (!fs.existsSync(`${dir}/asr/sherpa-onnx.node`)) {
  console.log('Tải bộ nghe tiếng nói...');
  const tgz = execFileSync('npm', ['pack', 'sherpa-onnx-win-x64@2.0.4', '--silent', '--pack-destination', dir], { shell: process.platform === 'win32' }).toString().trim();
  execFileSync('tar', ['-xzf', tgz], { cwd: dir });
  fs.mkdirSync(`${dir}/asr`, { recursive: true });
  for (const f of ['sherpa-onnx.node', 'sherpa-onnx-c-api.dll', 'onnxruntime.dll', 'onnxruntime_providers_shared.dll']) fs.renameSync(path.join(dir, 'package', f), `${dir}/asr/${f}`);
  fs.rmSync(path.join(dir, 'package'), { recursive: true }); fs.rmSync(path.join(dir, tgz));
}
fs.copyFileSync('resources/silero_vad.onnx', `${dir}/asr/silero_vad.onnx`);
