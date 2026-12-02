import { expect, test } from '@playwright/test';
import type { Page, TestInfo } from '@playwright/test';
import { PNG } from 'pngjs';
import { fixture } from './server.ts';
import type { Catalog, Point } from '../src/shared/model.ts';
import { fit, worldToScreen } from '../src/map/layout.ts';
import { body } from '../src/map/terrain.ts';
import { fitImage } from '../src/editor/viewport.ts';

let server: Awaited<ReturnType<typeof fixture>>;
let errors: string[];
test.beforeEach(async ({ page }) => {
  server = await fixture();
  errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await server.start();
});
test.afterEach(async () => {
  await server.cleanup();
  expect([...errors, ...server.stderr]).toEqual([]);
});

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const drawing = (page: Page) => page.locator('canvas[aria-label="描画キャンバス"]:visible');
const catalog = async (): Promise<Catalog> => (await fetch(server.url + '/api/catalog')).json();

async function editor(page: Page) {
  await page.goto(server.url);
  await button(page, '要素ライブラリ').click();
  await button(page, '＋ 新規').click();
  await expect(drawing(page)).toBeVisible();
}
async function field(page: Page, name: string, number: number) {
  const input = page.getByRole('spinbutton', { name, exact: true });
  await input.fill(String(number));
  await input.press('Enter');
}
async function dimensions(page: Page, width: number, height: number) {
  await field(page, '幅 px', width);
  await field(page, '高 px', height);
  await button(page, '切り抜き').click();
  await expect(drawing(page)).toHaveAttribute('width', String(width));
  await expect(drawing(page)).toHaveAttribute('height', String(height));
}
async function imgPoint(page: Page, x: number, y: number) {
  const image = drawing(page);
  const size = await image.boundingBox();
  if (!size) throw new Error('描画キャンバスが見つかりません');
  const width = Number(await image.getAttribute('width')), height = Number(await image.getAttribute('height'));
  return { x: size.x + (x + .5) * size.width / width, y: size.y + (y + .5) * size.height / height };
}
async function gesture(page: Page, outline: number[][], cancel = false) {
  const points = await Promise.all(outline.map(([x, y]) => imgPoint(page, x, y)));
  await path(page, points, cancel);
}
async function path(page: Page, points: Point[], cancel = false) {
  await page.mouse.move(points[0].x, points[0].y);
  await page.mouse.down();
  for (const { x, y } of points.slice(1)) await page.mouse.move(x, y);
  if (cancel) await page.keyboard.press('Escape');
  await page.mouse.up();
}
const rgba = (page: Page, x: number, y: number) => drawing(page).evaluate((node, p) =>
  Array.from((node as HTMLCanvasElement).getContext('2d')!.getImageData(p.x, p.y, 1, 1).data), { x, y });
const colors = (page: Page) => drawing(page).evaluate(node => {
  const canvas = node as HTMLCanvasElement;
  const ctx = canvas.getContext('2d')!;
  const bytes = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
  let painted = 0, intermediate = 0;
  for (let i = 0; i < bytes.length; i += 4) {
    if (bytes[i + 3]) painted++;
    if (bytes[i + 3] && (bytes[i] !== 255 || bytes[i + 1] !== 0 || bytes[i + 2] !== 0 || bytes[i + 3] !== 255)) intermediate++;
  }
  return { painted, intermediate, smoothing: ctx.imageSmoothingEnabled, imageRendering: getComputedStyle(canvas).imageRendering };
});
const screen = async (page: Page, info: TestInfo, name: string) => {
  const screenshot = await page.screenshot({ path: info.outputPath(`${name}.png`), animations: 'disabled' });
  await info.attach(name, { body: screenshot, contentType: 'image/png' });
};
const outline = (left: number, top: number, right: number, bottom: number) => [[left, top], [right, top], [right, bottom], [left, bottom]];

for (const [width, height, scale] of [[1920, 1080, 1], [1366, 768, 2]]) {
  test(`v1.3 uses the viewport and preserves opaque pixels at ${width}x${height} DPR ${scale}`, async ({ browser }, info) => {
    const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: scale });
    const page = await context.newPage();
    page.on('pageerror', error => errors.push(error.message));
    try {
      await editor(page);
      const area = page.locator('.draw-area:visible');
      const rect = (await area.boundingBox())!;
      console.log(`${width}x${height} DPR${scale}: ${rect.width}x${rect.height}`);
      expect(rect.width / width).toBeGreaterThanOrEqual(.6);
      expect(rect.height / height).toBeGreaterThanOrEqual(.7);
      await screen(page, info, `${width}-normal-64`);
      const original = await drawing(page).boundingBox();
      await button(page, '設定を閉じる').click();
      const closed = (await area.boundingBox())!;
      console.log(`${width}x${height} collapsed: ${closed.width}x${closed.height}`);
      expect(closed.width).toBeGreaterThan(rect.width);
      expect(await drawing(page).boundingBox()).toEqual(original);
      await expect(button(page, '正式保存')).toBeInViewport();
      await screen(page, info, `${width}-panel-closed`);
      await button(page, '設定を開く').click();

      await page.locator('input[type=color]:visible').fill('#ff0000');
      for (const [w, h] of [[64, 64], [256, 256], [1024, 1024], [128, 512], [512, 128]]) {
        if (w !== 64 || h !== 64) await dimensions(page, w, h);
        await button(page, '全体表示').click();
        const canvas = (await drawing(page).boundingBox())!;
        expect(canvas.width).toBeLessThanOrEqual(rect.width);
        expect(canvas.height).toBeLessThanOrEqual(rect.height);
        await screen(page, info, `${width}-fit-${w}x${h}`);
        await button(page, '100%').click();
        await button(page, 'ペン').click();
        await gesture(page, [[w / 2, h / 2]]);
        expect(await rgba(page, w / 2, h / 2)).toEqual([255, 0, 0, 255]);
        expect((await colors(page)).painted).toBe(1);
        await button(page, '消しゴム').click();
        await gesture(page, [[w / 2, h / 2]]);
        expect((await colors(page)).painted).toBe(0);
      }
      await dimensions(page, 256, 256);
      await button(page, '100%').click();
      await button(page, 'ペン').click();
      await gesture(page, [[30, 45]]);
      expect(await rgba(page, 30, 45)).toEqual([255, 0, 0, 255]);
      expect((await colors(page)).painted).toBe(1);
      await gesture(page, [[32, 48], [122, 48]]);
      for (const x of [32, 33, 60, 90, 121, 122]) expect((await rgba(page, x, 48))[3]).toBe(255);
      await field(page, 'ブラシ px', 5);
      await gesture(page, [[35, 62], [135, 82]]);
      expect((await rgba(page, 80, 71))[3]).toBe(255);
      await field(page, 'ブラシ px', 1);
      await button(page, '直線').click();
      await gesture(page, [[35, 93], [62, 121]]);
      await button(page, '矩形').click();
      await page.getByLabel('塗りつぶし', { exact: true }).check();
      await gesture(page, [[70, 100], [93, 121]]);
      await button(page, '消しゴム').click();
      await gesture(page, [[80, 112]]);
      expect((await rgba(page, 80, 112))[3]).toBe(0);
      expect((await rgba(page, 81, 112))[3]).toBe(255);
      const beforeZoom = await imgPoint(page, 80, 112);
      const cursor = { x: Math.round(beforeZoom.x), y: Math.round(beforeZoom.y) };
      await page.mouse.move(cursor.x, cursor.y);
      await page.mouse.wheel(0, -120);
      await expect(page.getByLabel('描画倍率')).toHaveText('200%');
      const afterZoom = await imgPoint(page, 80, 112);
      expect(afterZoom.x).toBeCloseTo(cursor.x + (beforeZoom.x - cursor.x) * 2, 3);
      expect(afterZoom.y).toBeCloseTo(cursor.y + (beforeZoom.y - cursor.y) * 2, 3);
      await screen(page, info, `${width}-zoom`);
      const box = (await area.boundingBox())!;
      const margin = { x: box.x + 12, y: box.y + 12 };
      await page.mouse.move(margin.x, margin.y);
      await page.keyboard.down('Space'); await page.mouse.down();
      await page.mouse.move(margin.x + 35, margin.y + 24);
      await page.mouse.up(); await page.keyboard.up('Space');
      const afterPan = await imgPoint(page, 80, 112);
      expect(afterPan.x - afterZoom.x).toBeCloseTo(35, 0);
      expect(afterPan.y - afterZoom.y).toBeCloseTo(24, 0);
      await screen(page, info, `${width}-pan`);
      expect(await colors(page)).toMatchObject({ intermediate: 0, smoothing: false, imageRendering: 'pixelated' });
      const beforeSave = await drawing(page).evaluate(node => (node as HTMLCanvasElement).toDataURL());
      await button(page, '基本設定').click();
      await page.getByLabel('名前', { exact:true }).fill(`ピクセル ${width}`);
      await button(page, '正式保存').click();
      await button(page, '要素ライブラリ').click();
      const item = page.locator('.library-list article').filter({ has: button(page, `ピクセル ${width}を配置`) });
      await item.getByRole('button', { name: '編集', exact: true }).click();
      await expect(drawing(page)).toBeVisible();
      expect(await drawing(page).evaluate(node => (node as HTMLCanvasElement).toDataURL())).toBe(beforeSave);
    } finally { await context.close(); }
  });
}

test('v1.3 applies successive lasso fills and erasures on release with history and cancellation', async ({ page }, info) => {
  await editor(page);
  await page.locator('input[type=color]:visible').fill('#ff0000');
  await button(page, '投げ縄塗り').click();
  await gesture(page, outline(8, 8, 25, 25));
  await gesture(page, [[30, 8], [54, 8], [54, 18], [42, 18], [42, 34], [30, 34]]);
  expect((await rgba(page, 15, 15))[3]).toBe(255);
  expect((await rgba(page, 33, 29))[3]).toBe(255);
  expect((await rgba(page, 50, 28))[3]).toBe(0);
  await button(page, 'Undo').click();
  expect((await rgba(page, 33, 29))[3]).toBe(0);
  await button(page, 'Redo').click();
  expect((await rgba(page, 33, 29))[3]).toBe(255);
  await gesture(page, outline(-3, 40, 10, 48));
  expect((await rgba(page, 0, 44))[3]).toBe(255);
  await page.getByLabel('ロック', { exact: true }).check();
  await button(page, '投げ縄消し').click();
  await gesture(page, outline(8, 8, 25, 25));
  expect((await rgba(page, 15, 15))[3]).toBe(255);
  await page.getByLabel('ロック', { exact: true }).uncheck();
  await button(page, '矩形選択').click();
  await gesture(page, [[10, 10], [19, 24]]);
  await button(page, '投げ縄消し').click();
  await gesture(page, outline(8, 8, 24, 26));
  expect((await rgba(page, 15, 15))[3]).toBe(0);
  expect((await rgba(page, 22, 15))[3]).toBe(255);
  await button(page, 'Undo').click();
  expect((await rgba(page, 15, 15))[3]).toBe(255);
  await gesture(page, outline(8, 8, 25, 25), true);
  expect((await rgba(page, 15, 15))[3]).toBe(255);
  const pending = await Promise.all(outline(8, 8, 25, 25).map(([x, y]) => imgPoint(page, x, y)));
  await page.mouse.move(pending[0].x, pending[0].y); await page.mouse.down();
  for (const point of pending.slice(1)) await page.mouse.move(point.x, point.y);
  const overlay = page.locator('.draw-overlay:visible');
  expect(await overlay.evaluate(node => (node as HTMLCanvasElement).getContext('2d')!.getImageData(15, 15, 1, 1).data[3])).toBeGreaterThan(0);
  await page.locator('.draw-area:visible').dispatchEvent('pointercancel', { pointerId: 1, bubbles: true });
  await page.mouse.up();
  expect((await rgba(page, 15, 15))[3]).toBe(255);
  expect(await overlay.evaluate(node => (node as HTMLCanvasElement).getContext('2d')!.getImageData(15, 15, 1, 1).data[3])).toBe(0);
  await button(page, '投げ縄塗り').click();
  await field(page, '不透明度 %', 50);
  const point = await imgPoint(page, 39, 40);
  await page.mouse.move(point.x, point.y);
  await page.mouse.wheel(0, -120);
  await page.mouse.move(point.x, point.y);
  await page.keyboard.down('Space'); await page.mouse.down();
  await page.mouse.move(point.x + 30, point.y + 22);
  await page.mouse.up(); await page.keyboard.up('Space');
  await gesture(page, outline(37, 37, 42, 42));
  expect((await rgba(page, 39, 40))[3]).toBe(128);
  await screen(page, info, 'lasso-painted');
});

test('v1.3 edits collision and anchor on the stable image and persists numeric edits', async ({ page }, info) => {
  await editor(page);
  await gesture(page, [[30, 50], [39, 52]]);
  await button(page, '基本設定').click();
  await page.getByLabel('名前', { exact: true }).fill('判定試験');
  await button(page, '当たり判定').click();
  const area = page.getByLabel('当たり判定作業領域');
  const outer = (await area.boundingBox())!;
  const fitted = fitImage(64, 64, Math.round(outer.width) - 2, Math.round(outer.height) - 2);
  const position = (x: number, y: number) => ({ x: outer.x + 1 + fitted.x + x * fitted.zoom, y: outer.y + 1 + fitted.y + y * fitted.zoom });
  const number = (name: string) => page.getByRole('spinbutton', { name, exact: true });
  await page.getByLabel('衝突形状').selectOption('circle');
  await field(page, '半径 px', 10);
  await button(page, '形状をリセット').click();
  await expect(number('半径 px')).toHaveValue('6');
  await field(page, '中心 X px', 24); await field(page, '中心 Y px', 44); await field(page, '半径 px', 8);
  await path(page, [position(24, 44), position(30, 47)]);
  await expect(number('中心 X px')).toHaveValue('30');
  await expect(number('中心 Y px')).toHaveValue('47');
  await path(page, [position(38, 47), position(43, 47)]);
  await expect(number('半径 px')).toHaveValue('13');
  await page.getByLabel('衝突形状').selectOption('rect');
  await field(page, '高さ px', 12);
  await path(page, [position(43, 53), position(47, 57)]);
  await expect(number('幅 px')).toHaveValue('30');
  await expect(number('高さ px')).toHaveValue('16');
  await button(page, 'アンカー編集').click();
  await path(page, [position(32, 64), position(36, 61)]);
  await expect(number('アンカー X px')).toHaveValue('36');
  await expect(number('アンカー Y px')).toHaveValue('61');
  await expect(number('中心 X px')).toHaveValue('32');
  const p = position(32, 49);
  await page.mouse.move(p.x, p.y); await page.mouse.wheel(0, -120);
  await page.mouse.move(p.x, p.y);
  await page.mouse.down({ button: 'middle' }); await page.mouse.move(p.x + 12, p.y + 16); await page.mouse.up({ button: 'middle' });
  await expect(number('中心 X px')).toHaveValue('32');
  await screen(page, info, 'collision-rectangle-and-anchor');
  await page.getByLabel('衝突形状').selectOption('none');
  await expect(number('幅 px')).toHaveCount(0);
  await page.getByLabel('衝突形状').selectOption('rect');
  await button(page, '正式保存').click();
  await button(page, '要素ライブラリ').click();
  const item = page.locator('.library-list article').filter({ has: button(page, '判定試験を配置') });
  await item.getByRole('button', { name: '編集', exact: true }).click();
  await button(page, '当たり判定').click();
  await expect(number('幅 px')).toHaveValue('30');
  await expect(number('アンカー X px')).toHaveValue('36');
  expect((await catalog()).definitions.find(def => def.name === '判定試験')?.collision).toMatchObject({ kind: 'rect', x: -4, y: -12, width: 30, height: 16 });
  await page.goto(server.url);
  await page.getByLabel('ワールド名').fill('判定配置試験');
  await button(page, '作成して開く').click();
  const map = page.getByLabel('ワールドマップ');
  await expect(map).toBeVisible();
  await button(page, '判定試験を配置').click();
  await map.click();
  await field(page, 'X', 1024); await field(page, 'Y', 1024);
  await field(page, '倍率', 2); await field(page, '角度 °', 90);
  await button(page, '設定').click();
  await page.getByLabel('デバッグパネル').check();
  await page.getByLabel('衝突範囲').check();
  await button(page, '閉じる').click();
  await button(page, '全体').click();
  const save = page.waitForResponse(response => response.url().endsWith('/api/world/save'));
  await button(page, '保存').click();
  expect((await save).ok()).toBe(true);
  const { worlds, definitions } = await catalog();
  const world = worlds.find(value => value.name === '判定配置試験')!;
  const placed = world.placements[0];
  expect(placed).toMatchObject({ x: 1024, y: 1024, scale: 2, rotation: 90 });
  const hitbox = body(placed, definitions.find(def => def.id === placed.definition)!)!;
  const pixels = PNG.sync.read(await map.screenshot());
  const camera = fit(world, pixels.width, pixels.height);
  // In a 90-degree rotation the rectangle's width runs along the screen Y axis.
  const sides = [
    worldToScreen({ x: hitbox.center.x, y: hitbox.center.y - hitbox.halfWidth }, camera),
    worldToScreen({ x: hitbox.center.x, y: hitbox.center.y + hitbox.halfWidth }, camera),
    worldToScreen({ x: hitbox.center.x - hitbox.halfHeight, y: hitbox.center.y }, camera),
    worldToScreen({ x: hitbox.center.x + hitbox.halfHeight, y: hitbox.center.y }, camera),
  ];
  await screen(page, info, 'collision-map-rotated-scaled');
  for (const side of sides) {
    let orange = false;
    const diagnostic = [];
    for (let y = Math.round(side.y) - 2; y <= Math.round(side.y) + 2; y++)
      for (let x = Math.round(side.x) - 2; x <= Math.round(side.x) + 2; x++) {
        const i = (y * pixels.width + x) * 4;
        const [r, g, b] = pixels.data.subarray(i, i + 3);
        if (r > 110 && r > g) diagnostic.push([x, y, r, g, b]);
        // A one-pixel stroke can blend into the green ground at fractional CSS coordinates.
        orange ||= r >= 160 && r - g >= 15 && g - b >= 12;
      }
    expect(orange, JSON.stringify({ side, camera, pixels: [pixels.width, pixels.height], diagnostic })).toBe(true);
  }
});

test('v1.3 manages tags and reuses a user image from an empty materials library', async ({ page }) => {
  await page.goto(server.url);
  await button(page, '設定').click();
  await page.getByText('タグ管理', { exact: true }).click();
  await page.getByLabel('タグ名', { exact: true }).fill('試験用');
  await button(page, 'タグを保存').click();
  await expect.poll(async () => (await catalog()).tags.some(tag => tag.name === '試験用')).toBe(true);
  const id = (await catalog()).tags.find(tag => tag.name === '試験用')!.id;
  await page.getByLabel('管理するタグを検索').fill('試験');
  await page.getByLabel('編集対象').selectOption(id);
  await page.getByLabel('タグ名', { exact: true }).fill('変更後');
  await button(page, 'タグを保存').click();
  await expect.poll(async () => (await catalog()).tags.find(tag => tag.id === id)?.name).toBe('変更後');
  await page.getByLabel('管理するタグを検索').clear();
  await page.getByLabel('タグ名', { exact: true }).fill('変更後');
  await button(page, 'タグを保存').click();
  await expect(page.getByText('同じ用途に同名のタグがあります', { exact: true })).toBeVisible();
  await page.getByLabel('編集対象').selectOption('ground');
  await expect(button(page, 'タグを削除')).toBeDisabled();
  await page.getByLabel('編集対象').selectOption('sample-animal-tag');
  page.once('dialog', dialog => dialog.accept());
  await button(page, 'タグを削除').click();
  await expect(page.getByText(/参照中のタグは削除できません/)).toBeVisible();
  await page.getByLabel('編集対象').selectOption(id);
  page.once('dialog', dialog => dialog.accept());
  await button(page, 'タグを削除').click();
  await expect.poll(async () => (await catalog()).tags.some(tag => tag.id === id)).toBe(false);
  await button(page, '閉じる').click();
  await button(page, '要素ライブラリ').click();
  await button(page, '＋ 新規').click();
  await button(page, '画像素材').click();
  const modal = page.getByRole('dialog', { name: '画像素材' });
  await expect(modal.getByText('画像素材なし')).toBeVisible();
  await modal.getByText('素材を登録', { exact: true }).click();
  const image = new PNG({ width: 16, height: 16 }); image.data.fill(255);
  await modal.getByLabel('素材画像を選択').setInputFiles({ name: 'user.png', mimeType: 'image/png', buffer: PNG.sync.write(image) });
  await modal.getByRole('button', { name: '参照', exact: true }).click();
  await expect(page.getByText('参照画像', { exact: true })).toBeVisible();
  await gesture(page, [[30, 35], [40, 35]]);
  await button(page, '基本設定').click();
  await page.getByLabel('名前', { exact:true }).fill('仮の名前');
  await page.getByLabel('タグの検索', { exact: true }).fill('同時登録');
  let releaseTag!: () => void;
  const allowTag = new Promise<void>(resolve => { releaseTag = resolve; });
  await page.route('**/api/tag/save', async route => { await allowTag; await route.continue(); }, { times: 1 });
  try {
    await button(page, '整理用に追加').click();
    await page.getByLabel('名前', { exact: true }).fill('自作');
  } finally { releaseTag(); }
  await expect(button(page, '同時登録を外す')).toBeVisible();
  await page.getByLabel('タグの検索', { exact: true }).fill('動物');
  await page.getByRole('checkbox', { name: '動物', exact: true }).check();
  await expect(button(page, '動物を外す')).toBeVisible();
  await button(page, '正式保存').click();
  await expect(button(page, '要素ライブラリ')).toBeVisible();
  const data = await catalog();
  const element = data.definitions.find(def => def.name === '自作')!;
  expect(element.tags).toHaveLength(2);
  expect(element.entity.follow).toEqual([]);
  expect(element.visuals.base.reference?.image).toBe(data.materials[0].image);
  const composed = await fetch(server.url + '/api/png/' + element.visuals.base.image);
  expect(PNG.sync.read(Buffer.from(await composed.arrayBuffer())).data[3]).toBe(0);
  await server.stop();
  await server.start();
  expect((await catalog()).tags.some(tag => tag.id === id)).toBe(false);
  expect((await catalog()).definitions.find(def => def.name === '自作')?.tags).toEqual(element.tags);
});
