import { chromium } from '@playwright/test';
import { totalmem, cpus, platform, release } from 'node:os';
import { performance as nodePerformance } from 'node:perf_hooks';
import { randomUUID } from 'node:crypto';
import { fixture } from './server.ts';
import { Store } from '../server/store.ts';
import { makeDefinition, makeWorld } from '../src/shared/model.ts';
import type { World } from '../src/shared/model.ts';
import { makePlacement } from '../src/map/layout.ts';
import { PNG } from 'pngjs';

const task = process.argv[2] ?? 'normal';
if (!['normal', 'stress', 'endurance'].includes(task)) throw new Error('Choose normal, stress or endurance');
const stress = task === 'stress';
const duration = Number(process.env.SANDBOX_BENCH_SECONDS ?? (task === 'endurance' ? 1800 : 60));
if (!Number.isFinite(duration) || duration < 1) throw new Error('Invalid measurement duration');
const fixed = stress ? 5000 : 1000, moving = stress ? 500 : 100;
const app = await fixture();
const store = new Store(app.root);
const defs = store.snapshot().definitions;
const tree = structuredClone(defs.find(def => def.id === 'sample-tree')!);
const rabbit = structuredClone(defs.find(def => def.id === 'sample-rabbit')!);
tree.collision.kind = 'none';
for (const def of [tree, rabbit]) {
  def.sample = false; def.id = randomUUID();
  if (stress) {
    const rgba = PNG.sync.read(store.image(def.visuals.base.image!));
    const big = new PNG({ width: 1024, height: 1024 });
    for (let y = 0; y < 1024; y++) for (let x = 0; x < 1024; x++) {
      const source = (Math.floor(y / 16) * 64 + Math.floor(x / 16)) * 4;
      big.data.set(rgba.data.subarray(source, source + 4), (y * 1024 + x) * 4);
    }
    def.visuals = { base: makeDefinition().visuals.base };
    def.visuals.base.width = 1024; def.visuals.base.height = 1024;
    def.visuals.base.image = store.addImage(PNG.sync.write(big));
  }
}
const world = makeWorld('測定', 2048, 2048);
let seed = 8347;
const random = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
for (let i = 0; i < fixed + moving; i++) {
  const x = 50 + random() * 1948, y = 50 + random() * 1948;
  world.placements.push(makePlacement(i < fixed ? tree : rabbit, { x, y }, 0, i, random));
}
store.update(data => {
  data.definitions.push(tree, rabbit); data.worlds.push(world);
  data.settings.debug = true; data.settings.worldAuto = false;
});
store.close();
const browser = await chromium.launch({ executablePath: process.env.SANDBOX_CHROMIUM, args: ['--enable-precise-memory-info', ...(process.env.SANDBOX_BENCH_CPU === '1' ? ['--disable-gpu'] : [])] });
try {
  await app.start();
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', event => { if (event.type() === 'error') errors.push(event.text()); });
  await page.goto(app.url);
  await page.getByRole('button', { name: '測定を開く' }).click();
  await page.getByLabel('ワールドマップ').waitFor();
  await page.getByRole('button', { name: 'ライブラリ', exact: true }).click();
  await page.getByRole('button', { name: '設定パネル', exact: true }).click();
  await page.getByRole('button', { name: '全体', exact: true }).click();
  await page.getByRole('button', { name: stress ? '5×' : '1×', exact: true }).click();
  const windows = [];
  console.log(JSON.stringify({ task, duration, fixed, moving, platform: platform(), release: release(), cpu: cpus()[0].model, cores: cpus().length, ram: totalmem(), chromium: browser.version(), renderer: await page.getByLabel("ワールドマップ").getAttribute("data-renderer") }));
  for (let remaining = duration; remaining > 0; remaining -= 60) {
    const samples = await page.evaluate(seconds => new Promise<{ count: number; elapsed: number; p95: number; heap: number | null }>(resolve => {
      const times: number[] = [];
      let first: number | undefined, last = 0;
      function measure(ms: number) {
        if (first === undefined) { first = ms; last = ms; }
        else { times.push(ms - last); last = ms; }
        if (ms - first < seconds * 1000) requestAnimationFrame(measure);
        else {
          const ordered = [...times].sort((a, b) => a - b);
          const memory = (performance as Performance & { memory?: { usedJSHeapSize: number } }).memory;
          resolve({ count: times.length, elapsed: ms - first, p95: ordered[Math.floor(ordered.length * .95)] ?? 0, heap: memory?.usedJSHeapSize ?? null });
        }
      }
      requestAnimationFrame(measure);
    }), Math.min(60, remaining));
    windows.push(samples);
    console.log(JSON.stringify({ window: windows.length, ...samples, fps: samples.count * 1000 / samples.elapsed,
      gameElapsed: await page.getByTestId('elapsed').innerText(), debug: await page.getByLabel('デバッグ').innerText() }));
  }
  await page.getByRole('button', { name: '停止', exact: true }).click();
  const start = nodePerformance.now();
  const saving = page.waitForResponse(response => response.url().endsWith('/api/world/save'));
  await page.getByRole('button', { name: '保存', exact: true }).click();
  const saved = await saving;
  const catalog = await (await fetch(app.url + '/api/catalog')).json() as { worlds: World[] };
  console.log(JSON.stringify({ saveMs: nodePerformance.now() - start, saveOk: saved.ok(), placements: catalog.worlds.find(candidate => candidate.id === world.id)?.placements.length,
    fps: windows.reduce((sum, window) => sum + window.count, 0) * 1000 / windows.reduce((sum, window) => sum + window.elapsed, 0), errors, stderr: app.stderr }));
  if (!saved.ok() || errors.length || app.stderr.length) process.exitCode = 1;
} finally {
  await browser.close();
  await app.cleanup();
}
