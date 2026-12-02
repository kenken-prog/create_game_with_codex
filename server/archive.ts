import { basename } from 'node:path';
import { createHash } from 'node:crypto';
import { Buffer } from 'node:buffer';
import { crc32 } from 'node:zlib';
import { fromBuffer } from 'yauzl';
import { ZipFile } from 'yazl';
import { catalog, defaultSettings, GROUND, imageReferences, imageId, newId, resetPlacementIds } from '../src/shared/model.ts';
import { addInitialTags, definitionTagIds, legacyTagUsage, tagNameKey } from './tags.ts';
import { checkReferences, pngSize, RequestError, Store } from './store.ts';

export const ZIP_LIMIT = 96 * 1024 * 1024;
export type ArchiveKind = 'element' | 'world' | 'backup';

export async function exportArchive(store: Store, kind: ArchiveKind, key?: string) {
  const data = store.snapshot();
  if (kind !== 'backup') {
    data.drafts = [];
    data.materials = [];
    data.settings = defaultSettings;
    data.worlds = kind === 'world' ? data.worlds.filter(world => world.id === key) : [];
    const definitions = new Set(data.worlds.flatMap(world => [...world.placements.map(p => p.definition), ...Object.keys(world.timers)]));
    data.definitions = data.definitions.filter(def => kind === 'element' ? def.id === key : definitions.has(def.id));
    if ((kind === 'element' && !data.definitions.length) || (kind === 'world' && !data.worlds.length))
      throw new RequestError('書き出し対象がありません', 404);
    const tags = new Set([GROUND, ...data.definitions.flatMap(definitionTagIds)]);
    data.tags = data.tags.filter(tag => tags.has(tag.id));
  }
  const manifest = Buffer.from(JSON.stringify({ version: 1, kind }));
  const metadata = Buffer.from(JSON.stringify(data));
  let size = manifest.length + metadata.length;
  const files: { key: string; png: Buffer }[] = [];
  if (metadata.length > 32 * 1024 * 1024) throw new RequestError('ZIPメタデータが上限を超えています', 413);
  for (const key of imageReferences(data)) {
    const png = store.image(key);
    size += png.length;
    if (size > ZIP_LIMIT - 2 * 1024 * 1024 || files.length >= 14998) throw new RequestError('ZIP展開容量が上限を超えています', 413);
    files.push({ key, png });
  }
  const zip = new ZipFile();
  const chunks: Buffer[] = [];
  const ready = new Promise<Buffer>((resolve, reject) => {
    zip.outputStream.on('data', chunk => chunks.push(chunk));
    zip.outputStream.on('end', () => resolve(Buffer.concat(chunks)));
    zip.outputStream.on('error', reject);
  });
  zip.addBuffer(manifest, 'manifest.json');
  zip.addBuffer(metadata, 'data.json');
  for (const { key, png } of files) zip.addBuffer(png, `png/${key}.png`);
  zip.end();
  return ready;
}

function entries(buffer: Buffer): Promise<Map<string, Buffer>> {
  return new Promise((resolve, reject) => {
    fromBuffer(buffer, { lazyEntries: true, validateEntrySizes: true, strictFileNames: true }, (error, zip) => {
      if (error || !zip) { reject(new RequestError('ZIPを読み込めません')); return; }
      const files = new Map<string, Buffer>();
      let uncompressed = 0;
      const fail = () => { zip.close(); reject(new RequestError('ZIPのパス、容量またはデータが不正です')); };
      zip.on('error', fail);
      zip.on('end', () => resolve(files));
      zip.on('entry', entry => {
        const { fileName, uncompressedSize } = entry;
        uncompressed += uncompressedSize;
        if (uncompressed > ZIP_LIMIT || zip.entryCount > 15000 || files.has(fileName) ||
          !(/^(manifest|data)\.json$/.test(fileName) || /^png\/[ild]-[0-9a-f]{64}\.png$/.test(fileName))) {
          fail(); return;
        }
        const limit = fileName.startsWith('png/') ? 8 * 1024 * 1024 : fileName === 'manifest.json' ? 512 : 32 * 1024 * 1024;
        if (uncompressedSize > limit || ((entry.externalFileAttributes >>> 16) & 0xf000) === 0xa000) { fail(); return; }
        zip.openReadStream(entry, (error, stream) => {
          if (error || !stream) { fail(); return; }
          const chunks: Buffer[] = [];
          stream.on('error', fail);
          stream.on('data', chunk => chunks.push(chunk));
          stream.on('end', () => {
            const data = Buffer.concat(chunks);
            if (crc32(data) !== (entry.crc32 >>> 0)) { fail(); return; }
            files.set(fileName, data); zip.readEntry();
          });
        });
      });
      zip.readEntry();
    });
  });
}

export async function importArchive(store: Store, buffer: Buffer, confirmed: boolean, client: string) {
  const files = await entries(buffer);
  const parse = (name: string): unknown => {
    try { return JSON.parse(files.get(name)?.toString() ?? ''); }
    catch { throw new RequestError(`${name}が不正です`); }
  };
  const manifest = parse('manifest.json') as { version?: number; kind?: string } | null;
  if (manifest?.version !== 1 || !['element', 'world', 'backup'].includes(manifest.kind ?? ''))
    throw new RequestError('対応していないZIP形式です');
  const raw = parse('data.json');
  const data = catalog.parse(raw);
  const oldTags = (raw as { tags: { usage?: string }[] }).tags;
  if (oldTags.some(tag => tag.usage === undefined)) {
    const legacy = data.tags.map((tag, index) => oldTags[index].usage === undefined ? { id: tag.id, name: tag.name } : tag);
    data.tags = legacyTagUsage(legacy, [...data.definitions, ...data.drafts]);
    if (manifest.kind === 'backup') addInitialTags(data.tags);
  }
  if ((manifest.kind === 'element' && (data.definitions.length !== 1 || data.worlds.length)) ||
    (manifest.kind === 'world' && data.worlds.length !== 1) || (manifest.kind !== 'backup' && (data.drafts.length || data.materials.length)))
    throw new RequestError('ZIPの種類と内容が一致しません');
  const images = new Map<string, Buffer>();
  for (const [name, image] of files) {
    if (!name.startsWith('png/')) continue;
    const key = imageId.parse(basename(name, '.png'));
    if (createHash('sha256').update(image).digest('hex') !== key.slice(2)) throw new RequestError('PNGの内容が一致しません');
    images.set(key, image);
  }
  checkReferences(data, key => {
    const image = images.get(key);
    if (!image) throw new RequestError('参照PNGがありません');
    return pngSize(image);
  });
  if (manifest.kind === 'backup') {
    if (!confirmed) throw new RequestError('全体復元の確認が必要です', 409);
    store.otherEditors(client);
  }
  for (const key of imageReferences(data)) store.addImage(images.get(key)!, key[0] as 'i' | 'l' | 'd');
  if (manifest.kind === 'backup') { store.replace(data); return; }
  store.update(current => {
    const rename = new Map<string, string>();
    for (const tag of data.tags) {
      if (tag.id === GROUND) continue;
      const matched = current.tags.find(candidate => candidate.usage === tag.usage && tagNameKey(candidate.name) === tagNameKey(tag.name));
      if (matched) { rename.set(tag.id, matched.id); continue; }
      const id = current.tags.some(candidate => candidate.id === tag.id) ? newId() : tag.id;
      rename.set(tag.id, id);
      current.tags.push({ ...tag, id });
    }
    const mapTags = (keys: string[]) => [...new Set(keys.map(key => rename.get(key) ?? key))];
    const definitions = new Map<string, string>();
    for (const def of data.definitions) {
      const key = current.definitions.some(existing => existing.id === def.id) || current.drafts.some(draft => draft.id === def.id) ? newId() : def.id;
      definitions.set(def.id, key);
      def.id = key;
      def.sample = false;
      def.tags = mapTags(def.tags);
      def.terrain.tags = mapTags(def.terrain.tags);
      def.spawn.terrain = mapTags(def.spawn.terrain);
      const input = def.entity;
      input.allowed = mapTags(input.allowed);
      input.approach = mapTags(input.approach);
      input.flee = mapTags(input.flee);
      input.follow = mapTags(input.follow);
      input.terrainSpeed = Object.fromEntries(Object.entries(input.terrainSpeed).map(([key, value]) => [rename.get(key) ?? key, value]));
      current.definitions.push(def);
    }
    const existingPlacements = new Set(current.worlds.flatMap(world => world.placements.map(p => p.id)));
    for (const world of data.worlds) {
      if (world.placements.some(p => existingPlacements.has(p.id))) resetPlacementIds(world);
      for (const p of world.placements) existingPlacements.add(p.id);
      if (current.worlds.some(existing => existing.id === world.id)) world.id = newId();
      world.sample = false;
      for (const p of world.placements) p.definition = definitions.get(p.definition)!;
      world.timers = Object.fromEntries(Object.entries(world.timers).map(([key, value]) => [definitions.get(key)!, value]));
      current.worlds.push(world);
    }
  });
}
