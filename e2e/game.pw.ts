import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { PNG } from 'pngjs';
import { fixture } from './server.ts';
import type { Catalog } from '../src/shared/model.ts';

let app: Awaited<ReturnType<typeof fixture>>;
test.beforeEach(async ({ page }) => {
  app = await fixture();
  page.on('pageerror', error => app.stderr.push(error.message));
  page.on('response', response => { if (response.status() >= 500) app.stderr.push(`HTTP Error: ${response.status()} ${response.url()}`); });
  await app.start();
});
test.afterEach(async () => {
  await app.cleanup();
  expect(app.stderr).toEqual([]);
});

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const snapshot = () => fetch(app.url + '/api/catalog').then(response => response.json()) as Promise<Catalog>;
const drawing = (page: Page) => page.locator('canvas[aria-label="描画キャンバス"]:visible');
const map = (page: Page) => page.locator('canvas[aria-label="ワールドマップ"]');
const fillNumber = async (page: Page, label: string, value: string) => {
  const field = page.getByRole('spinbutton', { name: label, exact: true });
  await field.fill(value);
  await field.press('Enter');
};
async function createWorld(page: Page, name: string) {
  await page.goto(app.url);
  await page.getByLabel('ワールド名').fill(name);
  await button(page, '作成して開く').click();
  await expect(map(page)).toBeVisible();
}
async function saveWorld(page: Page) {
  const response = page.waitForResponse(response => response.url().endsWith('/api/world/save'));
  await button(page, '保存').click();
  expect((await response).ok()).toBe(true);
  await expect(page.getByText(/保存済み/)).toBeVisible();
}
async function drawLine(page: Page) {
  await expect(drawing(page)).toBeVisible();
  const box = (await drawing(page).boundingBox())!;
  await page.mouse.move(box.x + box.width * .25, box.y + box.height * .29);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * .75, box.y + box.height * .72, { steps: 9 });
  await page.mouse.up();
}

test('draws and saves an original entity, places it at fractional coordinates, restarts and restores', async ({ page, context }) => {
  const uncaught: string[] = [];
  page.on('pageerror', error => uncaught.push(error.message));
  await createWorld(page, '制作ワールド');
  await button(page, '＋ 新規').click();
  await button(page, '基本設定').click();
  await page.getByLabel('名前', { exact: true }).fill('描いた動物');
  await page.getByLabel('種類', { exact: true }).selectOption('entity');
  await button(page, 'ビジュアル').click();
  await page.getByLabel('左右対称', { exact: true }).check();
  await drawLine(page);
  await button(page, 'Undo').click();
  await button(page, 'Redo').click();
  for (let i = 0; i < 9; i++) await button(page, '追加').click();
  await expect(page.getByText('レイヤー 10/10')).toBeVisible();
  await expect(button(page, '追加')).toBeDisabled();
  await fillNumber(page, '幅 px', '48');
  await button(page, '切り抜き').click();
  await expect(drawing(page)).toHaveAttribute('width', '48');
  await button(page, 'Undo').click();
  await expect(drawing(page)).toHaveAttribute('width', '64');
  await button(page, '正式保存').click();
  await expect(map(page)).toBeVisible();
  await button(page, '描いた動物を配置').click();
  await map(page).click();
  await fillNumber(page, 'X', '12.5');
  await fillNumber(page, 'Y', '37.25');
  await fillNumber(page, '角度 °', '17');
  await fillNumber(page, '倍率', '1.15');
  await fillNumber(page, 'Z-index', '2');
  await button(page, '1×').click();
  await button(page, '移動先指定').click();
  await map(page).click({ position: { x: 460, y: 400 } });
  await button(page, '停止').click();
  // Put the actor back at the fixed fractional coordinates after the command.
  await fillNumber(page, 'X', '12.5'); await fillNumber(page, 'Y', '37.25');
  await saveWorld(page);
  const before = await snapshot();
  expect(before.definitions.find(def => def.name === '描いた動物')?.visuals.base.layers).toHaveLength(10);
  const data = before.worlds.find(w => w.name === '制作ワールド')!;
  expect(data.elapsed).toBeGreaterThan(0);
  expect(data.placements[0]).toMatchObject({ x: 12.5, y: 37.25, z: 2, scale: 1.15, rotation: 17 });
  const second = await context.newPage();
  await second.goto(app.url);
  await button(second, '制作ワールドを開く').click();
  await expect(second.getByRole('status')).toContainText('別のタブ');
  await second.close();
  await button(page, '‹ ワールド').click();
  await expect(button(page, '制作ワールドを開く')).toBeVisible();
  await app.stop();
  await app.start();
  await page.goto(app.url);
  await button(page, '制作ワールドを開く').click();
  await expect(map(page)).toBeVisible();
  await expect(button(page, '停止')).toHaveAttribute('aria-pressed', 'true');
  expect((await snapshot()).worlds.find(w => w.id === data.id)?.placements).toEqual(data.placements);
  expect(uncaught).toEqual([]);
});

test('imports a reference and a paint layer, restores a draft, and excludes the reference from PNG', async ({ page }) => {
  await createWorld(page, '素材検証');
  await button(page, '＋ 新規').click();
  await button(page, '基本設定').click();
  await page.getByLabel('名前', { exact: true }).fill('参照つき');
  await button(page, 'ビジュアル').click();
  const image = new PNG({ width: 16, height: 16 });
  image.data.fill(255);
  const picture = { name: 'reference.png', mimeType: 'image/png', buffer: PNG.sync.write(image) };
  await page.getByLabel('画像を参照として開く', { exact: true }).setInputFiles(picture);
  await expect(page.getByText('参照画像', { exact: true })).toBeVisible();
  await drawLine(page);
  await button(page, '‹ 戻る').click();
  await button(page, '下書きのまま閉じる').click();
  await expect(map(page)).toBeVisible();
  let current = await snapshot();
  expect(current.definitions.some(def => def.name === '参照つき')).toBe(false);
  expect(current.drafts.find(def => def.name === '参照つき')?.visuals.base.reference).toBeTruthy();
  await page.getByText('下書き 1', { exact: true }).click();
  await button(page, '参照つき').click();
  await expect(drawing(page)).toBeVisible();
  await button(page, '正式保存').click();
  await expect(map(page)).toBeVisible();
  current = await snapshot();
  const def = current.definitions.find(def => def.name === '参照つき')!;
  const bytes = await (await fetch(app.url + '/api/png/' + def.visuals.base.image)).arrayBuffer();
  const composite = PNG.sync.read(Buffer.from(bytes));
  expect(composite.data[3]).toBe(0);
  expect(composite.data.some((value, i) => i % 4 === 3 && value === 255)).toBe(true);
  expect(current.drafts).toHaveLength(0);
  await button(page, '＋ 新規').click();
  await button(page, '基本設定').click();
  await page.getByLabel('名前', { exact: true }).fill('直接取り込み');
  await button(page, 'ビジュアル').click();
  await page.getByLabel('画像を直接登録', { exact: true }).setInputFiles(picture);
  await expect(button(page, '編集レイヤーに変換')).toBeVisible();
  await button(page, '正式保存').click();
  await expect(map(page)).toBeVisible();
  expect((await snapshot()).definitions.find(def => def.name === '直接取り込み')?.visuals.base).toMatchObject({ width: 16, height: 16, layers: [] });
});

test('edits a tiled area, paints a stroke and scatters with undo; keeps the camera through editor transitions', async ({ page }) => {
  await createWorld(page, '配置検証');
  await button(page, '草地を配置').click();
  await page.getByLabel('テクスチャ領域', { exact: true }).check();
  const box = (await map(page).boundingBox())!;
  const drag = async (x: number, y: number, x2: number, y2: number, steps = 6) => {
    await page.mouse.move(box.x + box.width * x, box.y + box.height * y);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * x2, box.y + box.height * y2, { steps });
    await page.mouse.up();
  };
  await drag(.47, .36, .60, .50);
  await expect(page.getByRole('spinbutton', { name: '領域幅' })).toBeVisible();
  await button(page, '木を配置').click();
  await button(page, '連続配置').click();
  await drag(.35, .56, .53, .55);
  await button(page, '散布').click();
  await drag(.42, .58, .53, .65);
  await button(page, 'Undo').click();
  await button(page, 'Redo').click();
  await button(page, '拡大').click();
  const zoom = await page.locator('.map-footer output').last().innerText();
  await button(page, '＋ 新規').click();
  await expect(drawing(page)).toBeVisible();
  await button(page, '‹ 戻る').click();
  await button(page, '破棄').click();
  await expect(map(page)).toBeVisible();
  expect(await page.locator('.map-footer output').last().innerText()).toBe(zoom);
  await button(page, 'UI非表示').click();
  await expect(button(page, '保存')).toBeHidden();
  await page.keyboard.press('Tab');
  await expect(button(page, '保存')).toBeVisible();
  await saveWorld(page);
  const w = (await snapshot()).worlds.find(w => w.name === '配置検証')!;
  expect(w.placements.filter(p => p.tile)).toHaveLength(1);
  expect(w.placements.filter(p => p.definition === 'sample-tree').length).toBeGreaterThan(15);
});

test('honors independent autosave toggles and rejects an invalid ZIP without changing saved content', async ({ page }) => {
  await page.clock.install();
  await createWorld(page, '設定検証');
  await button(page, '設定').click();
  const dialog = page.getByRole('dialog', { name: '設定' });
  await dialog.getByLabel('テーマ').selectOption('light');
  await dialog.getByLabel('ワールド自動保存').uncheck();
  await dialog.getByLabel('下書き自動保存').uncheck();
  await expect.poll(async () => (await snapshot()).settings).toMatchObject({ worldAuto: false, draftAuto: false, theme: 'light' });
  await dialog.getByLabel('要素・ワールドZIPを取り込む').setInputFiles({ name: 'invalid.zip', mimeType: 'application/zip', buffer: Buffer.from('bad zip') });
  await expect(dialog.getByText('ZIPを読み込めません')).toBeVisible();
  await dialog.getByRole('button', { name: '閉じる', exact: true }).click();
  await button(page, '木を配置').click();
  const rect = (await map(page).boundingBox())!;
  await page.mouse.click(rect.x + rect.width / 2, rect.y + rect.height / 2);
  await expect(page.getByRole('spinbutton', { name: 'X', exact: true })).toBeVisible();
  await page.clock.fastForward(61_000);
  expect((await snapshot()).worlds.find(w => w.name === '設定検証')?.placements).toHaveLength(0);
  await button(page, '＋ 新規').click();
  await drawLine(page);
  await page.clock.fastForward(33_000);
  expect((await snapshot()).drafts).toHaveLength(0);
  await button(page, '下書き保存').click();
  await expect.poll(async () => (await snapshot()).drafts.length).toBe(1);
});

test('selects the frontmost visible pixel, exposes overlap choices and respects layer locks', async ({ page }) => {
  await createWorld(page, '重なり検証');
  const box = (await map(page).boundingBox())!;
  const midpoint = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  await button(page, '岩を配置').click();
  await page.mouse.click(midpoint.x, midpoint.y);
  const x = Number(await page.getByRole('spinbutton', { name: 'X', exact: true }).inputValue());
  const y = Number(await page.getByRole('spinbutton', { name: 'Y', exact: true }).inputValue());
  await button(page, '木を配置').click();
  await page.mouse.click(midpoint.x, midpoint.y);
  await fillNumber(page, 'X', String(x)); await fillNumber(page, 'Y', String(y));
  await fillNumber(page, 'Z-index', '3');
  await button(page, '選択').click();
  const mark = midpoint.y - 6;
  await page.mouse.click(midpoint.x, mark);
  await expect(page.locator('.inspector strong')).toHaveText('木');
  await page.mouse.click(midpoint.x, mark, { button: 'right' });
  await expect(page.getByRole('menuitem', { name: '木 · Z3' })).toBeVisible();
  await page.getByRole('menuitem', { name: '岩 · Z0' }).click();
  await page.getByRole('menuitem', { name: '個体・配置情報' }).click();
  await expect(page.locator('.inspector strong')).toHaveText('岩');
  await page.getByText('描画レイヤー', { exact: true }).last().click();
  const layer = page.locator('.display-layers .row').filter({ hasText: '通常' });
  await layer.getByLabel('ロック').check();
  await page.mouse.click(midpoint.x, mark);
  await expect(page.getByText('選択なし', { exact: true })).toBeVisible();
  await layer.getByLabel('ロック').uncheck();
  await layer.getByLabel('表示').uncheck();
  await page.mouse.click(midpoint.x, mark);
  await expect(page.getByText('選択なし', { exact: true })).toBeVisible();
  await layer.getByLabel('表示').check();
  await page.mouse.click(midpoint.x, mark);
  await expect(page.locator('.inspector strong')).toHaveText('木');
});

test('works with external network requests disabled after setup', async ({ page }) => {
  const outside: string[] = [];
  await page.route('**/*', async route => {
    if (new URL(route.request().url()).origin === app.url) await route.continue();
    else { outside.push(route.request().url()); await route.abort('internetdisconnected'); }
  });
  await createWorld(page, 'オフライン検証');
  await button(page, 'ウサギを配置').click();
  await map(page).click();
  await saveWorld(page);
  expect(outside).toEqual([]);
});

test('releases browser resources across repeated editor and world transitions', async ({ page, context }) => {
  await page.goto(app.url);
  const protocol = await context.newCDPSession(page);
  const samples: { heap: number; documents: number; nodes: number; ms: number }[] = [];
  for (let i = 0; i < 8; i++) {
    const start = Date.now();
    await button(page, 'サンプルワールドを開く').click();
    await expect(map(page)).toBeVisible();
    await button(page, '＋ 新規').click();
    await drawLine(page);
    await button(page, '‹ 戻る').click();
    await button(page, '破棄').click();
    await expect(map(page)).toBeVisible();
    await button(page, '‹ ワールド').click();
    await expect(button(page, 'サンプルワールドを開く')).toBeVisible();
    await protocol.send('HeapProfiler.collectGarbage');
    const memory = await protocol.send('Runtime.getHeapUsage');
    const counters = await protocol.send('Memory.getDOMCounters');
    samples.push({ heap: memory.usedSize, documents: counters.documents, nodes: counters.nodes, ms: Date.now() - start });
  }
  console.log('反復 8 回', JSON.stringify(samples));
  expect(samples.at(-1)!.documents).toBeLessThanOrEqual(samples[1].documents + 2);
  expect(samples.at(-1)!.nodes).toBeLessThanOrEqual(samples[1].nodes + 200);
  expect((await snapshot()).drafts).toHaveLength(0);
});

test('registers JPEG terrain and WebP state art, then reloads the registered dimensions', async ({ page }) => {
  await createWorld(page, '形式検証');
  const bytes = async (mime: 'image/jpeg' | 'image/webp') => Buffer.from(await page.evaluate(type => {
    const canvas = document.createElement('canvas');
    canvas.width = 24; canvas.height = 32;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#38a877'; ctx.fillRect(0, 8, 24, 24);
    return canvas.toDataURL(type).split(',')[1];
  }, mime), 'base64');
  const jpeg = { name: 'terrain.jpeg', mimeType: 'image/jpeg', buffer: await bytes('image/jpeg') };
  const webp = { name: 'state.webp', mimeType: 'image/webp', buffer: await bytes('image/webp') };
  await button(page, '＋ 新規').click();
  await button(page, '基本設定').click();
  await page.getByLabel('名前', { exact: true }).fill('新しい地形');
  await page.getByLabel('種類', { exact: true }).selectOption('terrain');
  await button(page, 'ビジュアル').click();
  await page.getByLabel('画像を直接登録', { exact: true }).setInputFiles(jpeg);
  await expect(button(page, '編集レイヤーに変換')).toBeVisible();
  await button(page, '正式保存').click();
  await expect(map(page)).toBeVisible();
  await button(page, '＋ 新規').click();
  await button(page, '基本設定').click();
  await page.getByLabel('名前', { exact: true }).fill('差分あり');
  await page.getByLabel('種類', { exact: true }).selectOption('entity');
  await button(page, 'ビジュアル').click();
  await drawLine(page);
  await page.getByLabel('編集中の画像').selectOption('sleep');
  await page.getByLabel('画像を直接登録', { exact: true }).setInputFiles(webp);
  await expect(button(page, '編集レイヤーに変換')).toBeVisible();
  await button(page, '正式保存').click();
  await expect(map(page)).toBeVisible();
  const records = (await snapshot()).definitions;
  expect(records.find(def => def.name === '新しい地形')).toMatchObject({ kind: 'terrain', visuals: { base: { width: 24, height: 32 } } });
  const actor = records.find(def => def.name === '差分あり')!;
  expect(actor.visuals.sleep).toMatchObject({ width: 64, height: 64, image: expect.any(String) });
  expect(actor.visuals.sleep?.image).not.toBe(actor.visuals.base.image);
  const item = page.locator('.library-list article').filter({ has: button(page, '差分ありを配置') });
  await item.getByRole('button', { name: '編集', exact: true }).click();
  await page.getByLabel('編集中の画像').selectOption('sleep');
  await expect(button(page, '編集レイヤーに変換')).toBeVisible();
});

test('confirms map shrink, permits undo, and keeps sample originals independent', async ({ page }) => {
  await page.goto(app.url);
  const item = page.locator('.world-list article').filter({ has: button(page, 'サンプルワールドを開く') });
  await item.getByRole('button', { name: '複製', exact: true }).click();
  await button(page, 'サンプルワールド コピーを開く').click();
  await expect(map(page)).toBeVisible();
  await page.getByText('ワールド設定', { exact: true }).click();
  page.once('dialog', dialog => dialog.dismiss());
  await fillNumber(page, 'マップ幅', '300');
  await expect(page.getByRole('spinbutton', { name: 'マップ幅' })).toHaveValue('896');
  page.once('dialog', dialog => dialog.accept());
  await fillNumber(page, 'マップ幅', '300');
  await expect(page.getByRole('spinbutton', { name: 'マップ幅' })).toHaveValue('300');
  await saveWorld(page);
  let worlds = (await snapshot()).worlds;
  const original = worlds.find(w => w.sample)!;
  const revised = worlds.find(w => !w.sample)!;
  expect(original.width).toBe(896);
  expect(revised.width).toBe(300);
  expect(revised.placements.length).toBeLessThan(original.placements.length);
  await button(page, 'Undo').click();
  await saveWorld(page);
  worlds = (await snapshot()).worlds;
  const restored = worlds.find(w => w.id === revised.id)!;
  expect(restored.placements.map(p => p.order).sort((a, b) => a - b)).toEqual(original.placements.map(p => p.order).sort((a, b) => a - b));
  expect(restored.placements.some(p => original.placements.some(other => other.id === p.id))).toBe(false);
});

test('applies an edited definition to its existing placement without changing that placement', async ({ page }) => {
  await createWorld(page, '反映検証');
  const sample = page.locator('.library-list article').filter({ has: button(page, 'ウサギを配置') });
  await sample.getByRole('button', { name: '複製', exact: true }).click();
  await button(page, 'ウサギ コピーを配置').click();
  await map(page).click();
  await saveWorld(page);
  const prev = (await snapshot()).worlds.find(w => w.name === '反映検証')!.placements[0];
  await button(page, '定義を編集').click();
  await button(page, '基本設定').click();
  await expect(page.getByLabel('種類', { exact: true })).toHaveCount(0);
  await page.getByLabel('名前', { exact: true }).fill('編集した動物');
  await fillNumber(page, '最大体力', '25');
  await button(page, '正式保存').click();
  await expect(map(page)).toBeVisible();
  await expect(page.locator('.inspector strong')).toHaveText('編集した動物');
  await expect(page.locator('.state')).toContainText('25 / 25');
  let current = (await snapshot()).worlds.find(w => w.name === '反映検証')!.placements[0];
  expect(current).toMatchObject({ id: prev.id, definition: prev.definition, x: prev.x, y: prev.y, state: { hp: 25 } });
  await expect.poll(() => page.getByText('定義差し替え').count()).toBe(1);
  await expect(await page.locator('.inspector select').last().locator('option').allTextContents()).not.toContain('木');
  await page.getByLabel('定義差し替え').selectOption('sample-fish');
  const angle = page.getByRole('spinbutton', { name: '角度 °' });
  await expect(angle).toHaveValue('0');
  await saveWorld(page);
  current = (await snapshot()).worlds.find(w => w.name === '反映検証')!.placements[0];
  expect(current).toMatchObject({ id: prev.id, definition: 'sample-fish', x: prev.x, y: prev.y, state: { hp: 100 } });
});
