import { build } from 'esbuild';
import { pathToFileURL } from 'node:url';
const common = { bundle: true, platform: 'node', format: 'cjs', target: 'node22', external: ['electron', 'ffmpeg-static', '@ffprobe-installer/ffprobe'], logLevel: 'warning' };
export async function buildElectron() {
  await build({ ...common, entryPoints: ['electron/main.ts'], outfile: 'dist-electron/main.cjs' });
  await build({ ...common, entryPoints: ['electron/asr-worker.ts'], outfile: 'dist-electron/asr-worker.cjs' });
  await build({ ...common, entryPoints: ['electron/preload.ts'], outfile: 'dist-electron/preload.cjs' });
}
if (import.meta.url === pathToFileURL(process.argv[1]).href) await buildElectron();
