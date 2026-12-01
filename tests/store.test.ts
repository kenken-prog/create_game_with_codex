import { afterEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync, existsSync, readdirSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { PNG } from 'pngjs';
import { Store, changeDefinition } from '../server/store.ts';
import { gameServer, seedGround } from '../server/http.ts';
import { exportArchive, importArchive } from '../server/archive.ts';
import { makeDefinition, makeWorld } from '../src/shared/model.ts';

const roots: string[] = [];
const temp = () => {
  const path = mkdtempSync(join(tmpdir(), 'sandbox-test-'));
  roots.push(path);
  return path;
};
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { force: true, recursive: true }); });
const png = () => PNG.sync.write(new PNG({ width: 64, height: 64 }));
const fixture = (root: string) => {
  const store = new Store(root);
  seedGround(store);
  const def = makeDefinition();
  def.name = '絵';
  def.visuals.base.image = store.addImage(png());
  const w = makeWorld();
  store.update(data => { changeDefinition(data, def); data.worlds.push(w); });
  return { store, def, w };
};

describe('SQLite and PNG', () => {
  it('preserves the previous definition when a PNG is missing and reloads the save', () => {
    const root = temp();
    const { store, def } = fixture(root);
    const next = structuredClone(def);
    next.visuals.base.image = 'i-' + 'a'.repeat(64);
    expect(() => store.update(data => changeDefinition(data, next))).toThrow('画像が見つかりません');
    expect(() => store.addImage(Buffer.from('invalid'))).toThrow('PNG形式');
    store.close();
    const reopened = new Store(root);
    expect(reopened.image(def.visuals.base.image!)).toEqual(png());
    expect(reopened.snapshot().definitions[0].visuals.base.image).toBe(def.visuals.base.image);
    reopened.close();
  });
  it('rejects competing editors, copies a verified storage location, and keeps the source', () => {
    const parent = temp();
    const source = join(parent, 'source');
    const location = join(parent, 'location.json');
    const store = new Store(source, location);
    seedGround(store);
    const w = makeWorld();
    store.update(data => { data.worlds.push(w); });
    store.lease(w.id, 'a', 'claim');
    expect(() => store.lease(w.id, 'b', 'claim')).toThrow('別のタブ');
    expect(() => store.saveWorld(w, 'b')).toThrow('別のタブ');
    store.saveWorld({ ...w, name: '更新' }, 'a');
    store.move(join(parent, 'copied'), 'a');
    store.close();
    const reopened = new Store(source, location);
    expect(reopened.snapshot().worlds[0].name).toBe('更新');
    expect(existsSync(join(source, 'game.sqlite'))).toBe(true);
    reopened.close();
  });
  it('backs up before migration and rejects a newer schema', () => {
    const root = temp();
    mkdirSync(join(root, 'backups'));
    const old = new DatabaseSync(join(root, 'game.sqlite'));
    old.exec('CREATE TABLE old (value TEXT); INSERT INTO old VALUES (\'keep\')');
    old.close();
    const store = new Store(root);
    store.close();
    const archive = new DatabaseSync(join(root, 'backups', readdirSync(join(root, 'backups'))[0]), { readOnly: true });
    expect(archive.prepare('SELECT value FROM old').get()?.value).toBe('keep');
    archive.close();
    const future = new DatabaseSync(join(root, 'game.sqlite'));
    future.exec('PRAGMA user_version=999');
    future.close();
    expect(() => new Store(root)).toThrow('新しい保存形式');
  });
  it('round trips each ZIP and rejects invalid input before replacement', async () => {
    const { store, def, w } = fixture(temp());
    for (const [kind, key] of [['element', def.id], ['world', w.id]] as const) {
      await importArchive(store, await exportArchive(store, kind, key), false, 'test');
    }
    expect(store.snapshot().definitions).toHaveLength(2);
    expect(store.snapshot().worlds).toHaveLength(2);
    const zip = await exportArchive(store, 'backup');
    await expect(importArchive(store, zip, false, 'test')).rejects.toThrow('確認');
    await expect(importArchive(store, Buffer.from('bad ZIP'), true, 'test')).rejects.toThrow('ZIP');
    expect(store.snapshot().worlds).toHaveLength(2);
    await importArchive(store, zip, true, 'test');
    expect(readdirSync(join(store.root, 'backups'))).toHaveLength(1);
    store.close();
  });
  it('binds the API flow to an exact origin and refuses external POSTs', async () => {
    const { store, w } = fixture(temp());
    const server = gameServer(store, temp());
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    try {
      const address = server.address();
      if (!address || typeof address === 'string') throw new Error('listen');
      const root = `http://127.0.0.1:${address.port}`;
      const send = (origin: string) => fetch(root + '/api/world/lease', { method: 'POST', body: JSON.stringify({ id: w.id, action: 'claim' }),
        headers: { origin, 'content-type': 'application/json', 'x-sandbox-client': 'test' } });
      expect((await send('https://elsewhere.example')).status).toBe(403);
      expect((await send(root)).status).toBe(200);
    } finally {
      await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
      store.close();
    }
  });
});
