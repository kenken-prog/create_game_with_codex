import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { PNG } from 'pngjs';
import { expect, it } from 'vitest';
import { Store } from '../server/store.ts';
import { exportArchive, importArchive } from '../server/archive.ts';
import { seedSamples } from '../server/samples.ts';
import { tagReferences } from '../server/tags.ts';
import { makeDefinition, makeWorld } from '../src/shared/model.ts';
import { fillMask, maskFor, pixelAt, raster } from '../src/editor/pixels.ts';
import { collisionInImage, imageScale, moveAnchor, setCollision } from '../src/editor/collision.ts';
import { body, overlaps } from '../src/map/terrain.ts';
import { makePlacement } from '../src/map/layout.ts';
import { Simulation } from '../src/map/simulation.ts';
import { fitImage, zoomAt } from '../src/editor/viewport.ts';

it('uses pixel centers, clipping, even-odd fill, and existing selection on a lasso', () => {
  const image = raster(16, 16);
  const polygon = [{ x: -3, y: 1 }, { x: 10, y: 1 }, { x: 10, y: 5 }, { x: 4, y: 5 }, { x: 4, y: 12 }, { x: -3, y: 12 }];
  const clipping = maskFor(image, [{ x: 2, y: 0 }, { x: 11, y: 15 }], false);
  const mask = maskFor(image, polygon, true);
  fillMask(image, mask, [255, 0, 0, 128], clipping);
  expect(pixelAt(image, 0, 3)[3]).toBe(0);
  expect(pixelAt(image, 3, 9)[3]).toBe(128);
  expect(pixelAt(image, 8, 9)[3]).toBe(0);
  expect(pixelAt(image, 8, 2)[3]).toBe(128);
  expect(maskFor(image, [{ x: 2, y: 5 }, { x: 8, y: 5 }, { x: 10, y: 5 }], true).some(Boolean)).toBe(false);
  const bow = maskFor(image, [{ x: 1, y: 1 }, { x: 9, y: 9 }, { x: 1, y: 9 }, { x: 9, y: 1 }], true);
  expect(bow[1 * 16 + 5]).toBe(1);
  expect(bow[5 * 16 + 2]).toBe(0);
  expect(bow[8 * 16 + 5]).toBe(1);
});

it('fits bitmap dimensions and keeps the cursor over the same image coordinate after zoom', () => {
  const view = fitImage(256, 64, 1070, 600);
  expect(view.zoom).toBe(4);
  const cursor = { x: 300, y: 280 };
  const next = zoomAt(view, cursor, 7);
  expect((cursor.x - next.x) / next.zoom).toBeCloseTo((cursor.x - view.x) / view.zoom);
  expect((cursor.y - next.y) / next.zoom).toBeCloseTo((cursor.y - view.y) / view.zoom);
  expect(fitImage(1024, 1024, 1070, 600).zoom).toBeLessThan(1);
});

it('keeps a collision at its image position when anchoring changes and applies map rotation and scale', () => {
  const def = makeDefinition('entity');
  def.size = { width: 128, height: 64 };
  def.collision = { kind: 'rect', x: 8, y: -7, width: 20, height: 10 };
  expect(imageScale(def, { width: 64, height: 128 })).toEqual({ x: 2, y: .5 });
  const before = collisionInImage(def)!;
  const next = moveAnchor(def, { x: 20, y: 20 });
  expect(collisionInImage(next)?.center).toEqual(before.center);
  const hit = body({ x: 200, y: 100, scale: 2, rotation: 90 }, next)!;
  expect(hit.center).toEqual({ x: 126, y: 204 });
  expect(hit.halfWidth).toBe(20);
  expect(hit.halfHeight).toBe(10);
  expect(overlaps(hit, { center: { x: 126, y: 220 }, halfWidth: 2, halfHeight: 2, circle: true, angle: 0 })).toBe(true);
  expect(overlaps(hit, { center: { x: 142, y: 204 }, halfWidth: 2, halfHeight: 2, circle: true, angle: 0 })).toBe(false);
  expect(setCollision(next, { width: -1 }).collision.width).toBe(.01);
  expect(collisionInImage(setCollision(next, { kind: 'none' }))).toBeNull();
});

it('migrates a v1 save once and preserves existing tag IDs, user material and referenced old sample PNG', () => {
  const root = mkdtempSync(join(tmpdir(), 'sandbox-v13-migration-'));
  try {
    const before = new Store(root);
    const source = PNG.sync.write(new PNG({ width: 64, height: 64 }));
    const image = before.addImage(source);
    const def = makeDefinition('entity');
    def.name = '旧エンティティ';
    def.visuals.base.image = image;
    def.visuals.base.reference = { image, x: 0, y: 0, scale: 1, rotation: 0, opacity: .5 };
    def.entity.follow = ['existing-animal'];
    before.update(data => {
      data.tags = [data.tags.find(tag => tag.id === 'ground')!, { id: 'existing-animal', name: '動物', usage: 'behavior' }];
      data.definitions.push(def);
      data.drafts.push({ ...def, id: 'old-draft' });
      data.materials.push({ id: 'old-user', name: '取り込み画像', kind: 'part', image, tags: ['existing-animal'], sample: false },
        { id: 'sample-guide-0', name: '旧アタリ', kind: 'guide', image, tags: [], sample: true });
    });
    before.close();
    const legacy = new DatabaseSync(join(root, 'game.sqlite'));
    legacy.exec("UPDATE items SET json=json_remove(json,'$.usage') WHERE domain='tags'; PRAGMA user_version=1");
    legacy.close();
    const migrated = new Store(root);
    const saved = migrated.snapshot();
    expect(saved.tags.filter(tag => tag.name === '動物')).toEqual([{ id: 'existing-animal', name: '動物', usage: 'behavior' }]);
    expect(saved.tags.some(tag => tag.name === '河川')).toBe(true);
    expect(saved.definitions[0]).toEqual(def);
    expect(saved.drafts[0].visuals.base.reference?.image).toBe(image);
    expect(saved.materials.map(item => item.id)).toEqual(['old-user', 'sample-guide-0']);
    expect(migrated.image(image)).toEqual(source);
    expect(tagReferences(saved, 'existing-animal')).toEqual(['旧エンティティ', '旧エンティティ（下書き）', '取り込み画像（画像素材）']);
    migrated.update(data => { data.tags = data.tags.filter(tag => tag.name !== '河川'); });
    migrated.close();
    const reopened = new Store(root);
    expect(reopened.snapshot().tags.some(tag => tag.name === '河川')).toBe(false);
    expect(readdirSync(join(root, 'backups'))).toHaveLength(1);
    reopened.close();
  } finally { rmSync(root, { recursive: true, force: true }); }
});

it('imports a tag into an existing same-use label and keeps initial choices separate from sample rules', async () => {
  const source = mkdtempSync(join(tmpdir(), 'sandbox-v13-source-')), target = mkdtempSync(join(tmpdir(), 'sandbox-v13-target-'));
  const from = new Store(source), into = new Store(target);
  try {
    seedSamples(into);
    expect(into.snapshot().materials).toEqual([]);
    expect(into.snapshot().definitions.filter(def => def.sample)).toHaveLength(9);
    const def = makeDefinition('entity');
    def.name = 'タグ付き';
    const image = new PNG({ width: 64, height: 64 });
    def.visuals.base.image = from.addImage(PNG.sync.write(image));
    def.tags = ['source-id'];
    from.update(data => {
      data.tags.push({ id: 'source-id', name: '試験タグ', usage: 'behavior' });
      data.definitions.push(def);
    });
    into.update(data => data.tags.push({ id: 'existing-id', name: '試験タグ', usage: 'behavior' }));
    await importArchive(into, await exportArchive(from, 'element', def.id), false, 'test');
    const saved = into.snapshot();
    expect(saved.tags.filter(tag => tag.name === '試験タグ')).toHaveLength(1);
    const imported = saved.definitions.find(item => item.id === def.id)!;
    expect(imported.tags).toEqual(['existing-id']);
    expect(imported.entity.follow).toEqual([]);
    imported.entity.speed = 0;
    const follower = makeDefinition('entity');
    follower.entity.activity = 0;
    const world = makeWorld();
    const agent = makePlacement(follower, { x: 150, y: 150 }, 0, 0);
    world.placements = [agent, makePlacement(imported, { x: 210, y: 150 }, 0, 1)];
    const simulation = new Simulation(world, new Map([[follower.id, follower], [imported.id, imported]]), new Map(), () => undefined, () => .5);
    simulation.stepAgents(.2);
    expect(agent.state?.action).toBe('Idle');
    follower.entity.follow = ['existing-id'];
    world.elapsed += .3;
    simulation.stepAgents(.2);
    expect(agent.state?.action).toBe('Follow');
  } finally {
    from.close(); into.close();
    rmSync(source, { recursive: true, force: true }); rmSync(target, { recursive: true, force: true });
  }
});
