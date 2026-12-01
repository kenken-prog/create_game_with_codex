import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store } from '../server/store.ts';
import { seedGround } from '../server/http.ts';
import { seedSamples } from '../server/samples.ts';

export async function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'sandbox-browser-'));
  const store = new Store(root);
  seedGround(store);
  seedSamples(store);
  store.close();
  const probe = createServer();
  probe.listen(0, '127.0.0.1');
  await once(probe, 'listening');
  const address = probe.address();
  if (!address || typeof address === 'string') throw new Error('No loopback port');
  probe.close();
  await once(probe, 'close');
  const port = address.port;
  const url = `http://127.0.0.1:${port}`;
  let child: ReturnType<typeof spawn> | undefined;
  const stderr: string[] = [];
  const start = async () => {
    const env = { ...process.env, SANDBOX_DATA: root, SANDBOX_PORT: String(port) };
    delete (env as NodeJS.ProcessEnv).FORCE_COLOR;
    child = spawn(process.execPath, ['server/main.ts', '--production'], { env });
    child.stderr?.on('data', chunk => stderr.push(String(chunk)));
    for (let attempt = 0; attempt < 100; attempt++) {
      if (child.exitCode !== null) throw new Error(`Server exited: ${stderr.join('')}`);
      try { if ((await fetch(url + '/api/health')).ok) return; }
      catch (error) { if (!(error instanceof TypeError)) throw error; }
      await new Promise(resolve => setTimeout(resolve, 30));
    }
    throw new Error(`Server readiness timeout: ${stderr.join('')}`);
  };
  const stop = async () => {
    if (child && child.exitCode === null && !child.killed) {
      const closed = once(child, 'close');
      child.kill();
      await closed;
    }
  };
  const cleanup = async () => { await stop(); rmSync(root, { recursive: true, force: true }); };
  return { root, url, start, stop, cleanup, stderr };
}
