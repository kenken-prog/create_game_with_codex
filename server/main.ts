import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gameServer, seedGround } from './http.ts';
import { Store } from './store.ts';
import { seedSamples } from './samples.ts';

const root = fileURLToPath(new URL('../', import.meta.url));
const production = process.argv.includes('--production');
const dist = resolve(root, 'dist');
const port = Number(process.env.SANDBOX_PORT ?? 3000);
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('SANDBOX_PORT は1〜65535の整数を指定してください');
if (production && !existsSync(resolve(dist, 'index.html'))) throw new Error('ビルドがありません。npm run build を実行してください');
const data = resolve(process.env.SANDBOX_DATA ?? resolve(root, 'data'));
const store = new Store(data, process.env.SANDBOX_DATA ? resolve(data, '.data-location.json') : resolve(root, '.data-location.json'));
seedGround(store);
seedSamples(store);
try { store.collectUnusedImages(); }
catch (error) { console.warn('未参照画像の確認を中断しました', (error as Error).message); }
const vite = production ? undefined : await (await import('vite')).createServer({
  root, server: { middlewareMode: true, hmr: false }, appType: 'spa',
});
const server = gameServer(store, dist, vite && ((req, res) => vite.middlewares(req, res)));
server.on('error', (error: NodeJS.ErrnoException) => {
  console.error(error.code === 'EADDRINUSE' ? `ポート ${port} は既に使用されています。SANDBOX_PORT で変更できます。` : error.message);
  store.close();
  void vite?.close();
  process.exitCode = 1;
});
server.listen(port, '127.0.0.1', () => console.log(`箱庭 http://127.0.0.1:${port}/`));
for (const signal of ['SIGINT', 'SIGTERM'] as const) process.once(signal, () => {
  server.close(() => { store.close(); void vite?.close(); });
});
