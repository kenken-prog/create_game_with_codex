import { createHash, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync, cpSync, statfsSync, readdirSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve, sep } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { PNG } from 'pngjs';
import { catalog, defaultSettings, imageId, imageReferences, GROUND } from '../src/shared/model.ts';
import type { Catalog, Definition, Tag, World } from '../src/shared/model.ts';
import { addInitialTags, definitionTagIds, legacyTagUsage } from './tags.ts';

export class RequestError extends Error {
  readonly status: number;
  constructor(message: string, status = 400) { super(message); this.status = status; }
}

const format = 2;
const domains = ['worlds', 'definitions', 'drafts', 'materials', 'tags'] as const;
const folders = { i: 'images', l: 'layers', d: 'drafts' } as const;
const hash = (data: Buffer) => createHash('sha256').update(data).digest('hex');
const unique = (items: { id: string }[]) => new Set(items.map(item => item.id)).size === items.length;
const allowedId = (key: string) => imageId.parse(key);

export function pngSize(data: Buffer) {
  if (data.length < 33 || data.length > 8 * 1024 * 1024 || data.toString('hex', 0, 8) !== '89504e470d0a1a0a' || data.toString('ascii', 12, 16) !== 'IHDR')
    throw new RequestError('PNG形式が不正です');
  const width = data.readUInt32BE(16);
  const height = data.readUInt32BE(20);
  if (!width || !height || width > 1024 || height > 1024) throw new RequestError('PNG寸法は1〜1024 px');
  try { PNG.sync.read(data); } catch { throw new RequestError('PNGを読み込めません'); }
  return { width, height };
}

function atomicFile(path: string, bytes: Buffer | string) {
  const temp = `${path}.${randomUUID()}.tmp`;
  try {
    writeFileSync(temp, bytes, { flag: 'wx', flush: true });
    renameSync(temp, path);
  } finally { rmSync(temp, { force: true }); }
}

function migrate(db: DatabaseSync, root: string) {
  const version = Number(db.prepare('PRAGMA user_version').get()?.user_version);
  if (version > format) throw new RequestError('新しい保存形式です。対応版を起動するか、旧版のバックアップを復元してください。');
  if (version === format) return;
  if (db.prepare("SELECT name FROM sqlite_master WHERE type='table'").get()) backup(db, root);
  db.exec('BEGIN IMMEDIATE');
  try {
    db.exec(`CREATE TABLE IF NOT EXISTS items (domain TEXT NOT NULL, id TEXT NOT NULL, json TEXT NOT NULL, PRIMARY KEY(domain,id));
      CREATE TABLE IF NOT EXISTS prefs (id INTEGER PRIMARY KEY CHECK (id=1), json TEXT NOT NULL);`);
    const oldTags = db.prepare("SELECT json FROM items WHERE domain='tags'").all().map(row => JSON.parse(String(row.json)) as Tag);
    const definitions = db.prepare("SELECT json FROM items WHERE domain IN ('definitions','drafts')").all().map(row => JSON.parse(String(row.json)) as Definition);
    const tags = legacyTagUsage(oldTags, definitions);
    addInitialTags(tags);
    const putTag = db.prepare("INSERT INTO items VALUES ('tags',?,?) ON CONFLICT(domain,id) DO UPDATE SET json=excluded.json");
    for (const tag of tags) putTag.run(tag.id, JSON.stringify(tag));
    db.exec(`PRAGMA user_version = ${format}; COMMIT`);
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

function backup(db: DatabaseSync, root: string) {
  const file = join(root, 'backups', `${new Date().toISOString().replace(/[:.]/g, '-')}-${randomUUID()}.sqlite`);
  db.prepare('VACUUM INTO ?').run(file);
  return file;
}

type ImageSize = { width: number; height: number };
export function checkReferences(data: Catalog, image: (id: string) => ImageSize) {
  for (const domain of domains) if (!unique(data[domain])) throw new RequestError('IDが重複しています');
  const definitions = new Map(data.definitions.map(def => [def.id, def]));
  const tags = new Set(data.tags.map(tag => tag.id));
  const verifyTags = (items: string[]) => {
    if (items.some(tag => !tags.has(tag))) throw new RequestError('参照タグがありません');
  };
  if (!tags.has(GROUND)) throw new RequestError('基本地面タグがありません');
  for (const def of [...data.definitions, ...data.drafts]) {
    verifyTags(definitionTagIds(def));
  }
  for (const item of data.materials) verifyTags(item.tags);
  for (const w of data.worlds) {
    for (const p of w.placements) {
      const def = definitions.get(p.definition);
      if (!def || !!p.state !== (def.kind === 'entity') || (p.tile && def.kind !== 'terrain'))
        throw new RequestError('配置の参照が不正です');
    }
    if (Object.keys(w.timers).some(key => !definitions.has(key))) throw new RequestError('発生タイマーの参照先がありません');
  }
  const sizes = new Map([...imageReferences(data)].map(key => [key, image(key)]));
  for (const def of [...data.definitions, ...data.drafts]) {
    for (const art of Object.values(def.visuals)) {
      if (!art) continue;
      for (const key of [...art.layers.map(item => item.image), ...(art.image ? [art.image] : [])]) {
        const size = sizes.get(key);
        if (!size || size.width !== art.width || size.height !== art.height) throw new RequestError('ドキュメントとPNGの寸法が一致しません');
      }
    }
  }
}

export class Store {
  private db: DatabaseSync;
  private thumbnails = new Map<string, Buffer>();
  private imageSizes = new Map<string, { stat: string; size: ImageSize }>();
  private leases = new Map<string, { client: string; until: number }>();
  root: string;
  readonly locationFile?: string;
  constructor(defaultRoot: string, locationFile?: string) {
    this.locationFile = locationFile;
    const requested = locationFile && existsSync(locationFile) ? JSON.parse(readFileSync(locationFile, 'utf8')).root as string : defaultRoot;
    if (!isAbsolute(requested)) throw new RequestError('保存先が不正です');
    this.root = requested;
    this.db = this.open(this.root);
  }
  private open(root: string) {
    for (const folder of [...Object.values(folders), 'backups']) mkdirSync(join(root, folder), { recursive: true });
    const db = new DatabaseSync(join(root, 'game.sqlite'));
    try {
      migrate(db, root);
      db.exec('PRAGMA busy_timeout=3000; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL');
      return db;
    } catch (error) { db.close(); throw error; }
  }
  close() { this.db.close(); }
  private imagePath(key: string, root = this.root) {
    allowedId(key);
    return join(root, folders[key[0] as keyof typeof folders], `${key}.png`);
  }
  image(key: string) {
    try { return readFileSync(this.imagePath(key)); }
    catch { throw new RequestError('画像が見つかりません', 404); }
  }
  thumbnail(key: string) {
    const existing = this.thumbnails.get(key);
    if (existing) {
      this.thumbnails.delete(key);
      this.thumbnails.set(key, existing);
      return existing;
    }
    const data = this.image(key);
    const source = PNG.sync.read(data);
    const factor = Math.min(1, 96 / Math.max(source.width, source.height));
    if (factor === 1) return data;
    const width = Math.max(1, Math.round(source.width * factor)), height = Math.max(1, Math.round(source.height * factor));
    const result = new PNG({ width, height });
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      const sourceIndex = (Math.floor(y * source.height / height) * source.width + Math.floor(x * source.width / width)) * 4;
      result.data.set(source.data.subarray(sourceIndex, sourceIndex + 4), (y * width + x) * 4);
    }
    const png = PNG.sync.write(result);
    this.thumbnails.set(key, png);
    if (this.thumbnails.size > 64) this.thumbnails.delete(this.thumbnails.keys().next().value!);
    return png;
  }
  private imageSize(key: string): ImageSize {
    const path = this.imagePath(key);
    let stamp: string;
    try {
      const stat = statSync(path);
      stamp = `${stat.size}:${stat.mtimeMs}`;
    } catch { throw new RequestError('画像が見つかりません', 404); }
    const found = this.imageSizes.get(key);
    if (found?.stat === stamp) return found.size;
    const size = pngSize(this.image(key));
    this.imageSizes.set(key, { stat: stamp, size });
    return size;
  }
  addImage(data: Buffer, role: keyof typeof folders = 'i') {
    const size = pngSize(data);
    const key = `${role}-${hash(data)}`;
    const path = this.imagePath(key);
    if (!existsSync(path) || (!this.imageSizes.has(key) && hash(readFileSync(path)) !== key.slice(2))) atomicFile(path, data);
    const stat = statSync(path);
    this.imageSizes.set(key, { stat: `${stat.size}:${stat.mtimeMs}`, size });
    return key;
  }
  snapshot(): Catalog {
    const result: Catalog = { worlds: [], definitions: [], drafts: [], materials: [], tags: [], settings: defaultSettings };
    for (const row of this.db.prepare('SELECT domain,json FROM items ORDER BY rowid').all()) {
      const domain = row.domain as typeof domains[number];
      if (domains.includes(domain)) result[domain].push(JSON.parse(String(row.json)) as never);
    }
    const row = this.db.prepare('SELECT json FROM prefs WHERE id=1').get();
    if (row) result.settings = JSON.parse(String(row.json));
    return result;
  }
  private write(before: Catalog, after: Catalog) {
    const remove = this.db.prepare('DELETE FROM items WHERE domain=? AND id=?');
    const put = this.db.prepare('INSERT INTO items (domain,id,json) VALUES (?,?,?) ON CONFLICT(domain,id) DO UPDATE SET json=excluded.json');
    this.db.exec('BEGIN IMMEDIATE');
    try {
      for (const domain of domains) {
        const previous = new Map(before[domain].map(item => [item.id, JSON.stringify(item)]));
        for (const item of after[domain]) {
          const json = JSON.stringify(item);
          if (previous.get(item.id) !== json) put.run(domain, item.id, json);
          previous.delete(item.id);
        }
        for (const key of previous.keys()) remove.run(domain, key);
      }
      const settings = JSON.stringify(after.settings);
      if (settings !== JSON.stringify(before.settings))
        this.db.prepare('INSERT INTO prefs VALUES (1,?) ON CONFLICT(id) DO UPDATE SET json=excluded.json').run(settings);
      this.db.exec('COMMIT');
    } catch (error) { this.db.exec('ROLLBACK'); throw error; }
  }
  update(change: (data: Catalog) => void, check = true) {
    const previous = this.snapshot();
    const working = structuredClone(previous);
    change(working);
    const next = catalog.parse(working);
    if (check) checkReferences(next, key => this.imageSize(key));
    this.write(previous, next);
    return next;
  }
  replace(data: Catalog) {
    checkReferences(data, key => this.imageSize(key));
    backup(this.db, this.root);
    this.write(this.snapshot(), data);
    this.leases.clear();
  }
  lease(key: string, client: string, action: 'claim' | 'release' | 'require') {
    const old = this.leases.get(key);
    if (action === 'release') {
      if (old?.client === client) this.leases.delete(key);
      return;
    }
    const active = old && old.until >= Date.now();
    if ((active && old.client !== client) || (action === 'require' && !active))
      throw new RequestError('別のタブで編集中、または編集権が切れました', 409);
    this.leases.set(key, { client, until: Date.now() + 20_000 });
  }
  claimWorld(key: string, client: string) {
    const saved = this.db.prepare("SELECT json_extract(json, '$.sample') AS sample FROM items WHERE domain='worlds' AND id=?").get(key);
    if (!saved || saved.sample) throw new RequestError('ワールドがありません', 404);
    this.lease(key, client, 'claim');
  }
  otherEditors(client: string, keys?: Set<string>) {
    for (const [key, value] of this.leases) {
      if (value.until >= Date.now() && value.client !== client && (!keys || keys.has(key)))
        throw new RequestError('対象のワールドを別のタブで編集中です', 409);
    }
  }
  saveWorld(next: World, client: string) {
    this.lease(next.id, client, 'require');
    this.update(data => {
      const index = data.worlds.findIndex(w => w.id === next.id && !w.sample);
      if (index < 0) throw new RequestError('編集できるワールドがありません', 404);
      const defs = new Map(data.definitions.map(def => [def.id, def]));
      for (const p of next.placements) {
        const def = defs.get(p.definition);
        if (!def || !!p.state !== (def.kind === 'entity') || (p.tile && def.kind !== 'terrain')) throw new RequestError('配置の参照が不正です');
        if (p.state) p.state.hp = Math.min(p.state.hp, def.entity.hp);
      }
      if (Object.keys(next.timers).some(key => !defs.has(key))) throw new RequestError('発生タイマーの参照先がありません');
      data.worlds[index] = { ...next, updated: Date.now(), sample: false };
    }, false);
  }
  collectUnusedImages(now = Date.now()) {
    const protectedImages = imageReferences(this.snapshot());
    for (const file of readdirSync(join(this.root, 'backups'), { withFileTypes: true })) {
      if (!file.isFile() || !file.name.endsWith('.sqlite')) continue;
      const db = new DatabaseSync(join(this.root, 'backups', file.name), { readOnly: true });
      try {
        if (!db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='items'").get()) return;
        for (const row of db.prepare("SELECT json FROM items WHERE domain IN ('definitions','drafts','materials')").iterate()) {
          const saved = JSON.parse(String(row.json));
          if (saved.image) protectedImages.add(saved.image);
          if (saved.visuals) for (const key of imageReferences({ definitions: [saved], drafts: [], materials: [] })) protectedImages.add(key);
        }
      } finally { db.close(); }
    }
    // A browser may be staging a PNG for a save. Keep recent unreferenced uploads.
    const olderThan = now - 7 * 24 * 60 * 60 * 1000;
    for (const folder of Object.values(folders)) {
      for (const entry of readdirSync(join(this.root, folder), { withFileTypes: true })) {
        const key = entry.name.slice(0, -4);
        if (!entry.isFile() || !entry.name.endsWith('.png') || !imageId.safeParse(key).success || protectedImages.has(key)) continue;
        const path = this.imagePath(key);
        if (statSync(path).mtimeMs < olderThan) { rmSync(path); this.imageSizes.delete(key); }
      }
    }
  }
  usage() {
    const size = (path: string): number => readdirSync(path, { withFileTypes: true }).reduce((sum, item) => {
      const child = join(path, item.name);
      return sum + (item.isDirectory() ? size(child) : item.isFile() ? statSync(child).size : 0);
    }, 0);
    return { root: this.root, bytes: size(this.root) };
  }
  move(destination: string, client: string) {
    this.otherEditors(client);
    if (!isAbsolute(destination)) throw new RequestError('ローカルの絶対パスを指定してください');
    const target = resolve(destination);
    if (target === this.root) return;
    if (!this.locationFile || target.startsWith(this.root + sep) || (existsSync(target) && readdirSync(target).length))
      throw new RequestError('空の新しい保存先を指定してください');
    if (process.platform === 'win32' && !/^[A-Za-z]:[\\/]/.test(target)) throw new RequestError('ローカルドライブを指定してください');
    mkdirSync(target, { recursive: true });
    const { bavail, bsize } = statfsSync(target);
    if (bavail * bsize < this.usage().bytes) throw new RequestError('保存先の空き容量が不足しています');
    const snapshot = this.snapshot();
    let candidate: DatabaseSync | undefined;
    try {
      this.db.prepare('VACUUM INTO ?').run(join(target, 'game.sqlite'));
      for (const folder of [...Object.values(folders), 'backups']) cpSync(join(this.root, folder), join(target, folder), { recursive: true });
      candidate = this.open(target);
      if (candidate.prepare('PRAGMA quick_check').get()?.quick_check !== 'ok') throw new RequestError('コピーしたDBを検証できません');
      checkReferences(snapshot, key => pngSize(readFileSync(this.imagePath(key, target))));
      mkdirSync(dirname(this.locationFile), { recursive: true });
      atomicFile(this.locationFile, JSON.stringify({ root: target }));
    } catch (error) { candidate?.close(); throw error; }
    this.db.close();
    this.db = candidate;
    this.root = target;
    this.imageSizes.clear();
    this.thumbnails.clear();
  }
}

export function changeDefinition(data: Catalog, next: Definition) {
  const previous = data.definitions.find(def => def.id === next.id);
  if (previous?.sample) throw new RequestError('サンプルは読み取り専用です');
  for (const world of data.worlds) {
    for (const p of world.placements) {
      if (p.definition !== next.id) continue;
      if (previous?.kind !== next.kind) throw new RequestError('配置中の要素は種類を変更できません');
      if (p.state) p.state.hp = Math.min(p.state.hp, next.entity.hp);
    }
  }
  data.definitions = [...data.definitions.filter(def => def.id !== next.id), { ...next, updated: Date.now(), sample: false }];
  data.drafts = data.drafts.filter(def => def.id !== next.id);
}
