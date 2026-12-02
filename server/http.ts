import { createServer } from 'node:http';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { createReadStream, existsSync, statSync } from 'node:fs';
import { extname, resolve, sep } from 'node:path';
import { z, ZodError } from 'zod';
import { definition, editable, GROUND, id, material, settings, tag, world } from '../src/shared/model.ts';
import { exportArchive, importArchive, ZIP_LIMIT } from './archive.ts';
import { tagNameKey, tagReferences } from './tags.ts';
import { changeDefinition, RequestError, Store } from './store.ts';

const clientHeader = (req: IncomingMessage) => id.parse(req.headers['x-sandbox-client']);
const media = new Map([['.html', 'text/html; charset=utf-8'], ['.js', 'text/javascript; charset=utf-8'], ['.css', 'text/css; charset=utf-8'], ['.png', 'image/png']]);

async function bytes(req: IncomingMessage, limit: number) {
  const chunks: Buffer[] = [];
  let total = 0;
  let tooLarge = false;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > limit) tooLarge = true;
    else chunks.push(chunk);
  }
  if (tooLarge) throw new RequestError('データ容量が上限を超えています', 413);
  return Buffer.concat(chunks);
}

function json(res: ServerResponse, body: unknown, status = 200) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(body));
}

export function gameServer(store: Store, staticRoot: string, dev?: (req: IncomingMessage, res: ServerResponse) => void) {
  return createServer(async (req, res) => {
    try {
      const host = req.headers.host ?? '';
      if (!/^127\.0\.0\.1(?::\d+)?$/.test(host)) throw new RequestError('ローカルURLを使用してください', 403);
      const origin = `http://${host}`;
      const url = new URL(req.url ?? '/', origin);
      const path = decodeURIComponent(url.pathname);
      const read = req.method === 'GET' || req.method === 'HEAD';
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Referrer-Policy', 'no-referrer');
      res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
      if (!read && (req.method !== 'POST' || req.headers.origin !== origin || req.headers['sec-fetch-site'] === 'cross-site'))
        throw new RequestError('このオリジンからの変更要求は拒否されました', 403);
      if (!path.startsWith('/api/')) {
        if (!read) throw new RequestError('該当する操作がありません', 404);
        if (dev) { dev(req, res); return; }
        const file = resolve(staticRoot, path === '/' ? 'index.html' : `.${path}`);
        if (!file.startsWith(staticRoot + sep) || !media.has(extname(file)) || !existsSync(file) || !statSync(file).isFile())
          throw new RequestError('ファイルがありません', 404);
        res.writeHead(200, { 'Content-Type': media.get(extname(file))!, 'Content-Length': statSync(file).size,
          'Content-Security-Policy': "default-src 'self'; img-src 'self' blob: data:; style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-eval'; worker-src 'self' blob:; frame-ancestors 'none'" });
        if (req.method === 'HEAD') res.end(); else createReadStream(file).pipe(res);
        return;
      }
      if (read) {
        if (path === '/api/catalog') { json(res, store.snapshot()); return; }
        if (path === '/api/health') { json(res, { ok: true, pid: process.pid }); return; }
        if (path === '/api/storage') { json(res, store.usage()); return; }
        if (path.startsWith('/api/png/') || path.startsWith('/api/thumb/')) {
          const key = path.split('/').at(-1)!;
          const image = path.startsWith('/api/thumb/') ? store.thumbnail(key) : store.image(path.slice('/api/png/'.length));
          res.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'private, max-age=31536000, immutable' });
          res.end(image); return;
        }
        if (path === '/api/export') {
          const kind = z.enum(['element', 'world', 'backup']).parse(url.searchParams.get('kind'));
          const zip = await exportArchive(store, kind, url.searchParams.get('id') ?? undefined);
          res.writeHead(200, { 'Content-Type': 'application/zip', 'Content-Disposition': `attachment; filename="sandbox-${kind}.zip"` });
          res.end(zip); return;
        }
        throw new RequestError('該当する操作がありません', 404);
      }
      const client = clientHeader(req);
      if (path === '/api/import') {
        await importArchive(store, await bytes(req, ZIP_LIMIT), url.searchParams.get('replace') === 'yes', client);
        json(res, { ok: true }); return;
      }
      if (path === '/api/png') {
        const role = z.enum(['i', 'l', 'd']).parse(url.searchParams.get('role') ?? 'i');
        json(res, { id: store.addImage(await bytes(req, 8 * 1024 * 1024), role) }); return;
      }
      if (!req.headers['content-type']?.startsWith('application/json')) throw new RequestError('JSONを指定してください', 415);
      const payload = JSON.parse((await bytes(req, 16 * 1024 * 1024)).toString('utf8')) as unknown;
      const key = z.object({ id });
      switch (path) {
        case '/api/world/lease': {
          const { id, action } = key.extend({ action: z.enum(['claim', 'release']) }).parse(payload);
          if (action === 'claim') store.claimWorld(id, client);
          else store.lease(id, client, 'release');
          break;
        }
        case '/api/world/new': {
          const next = world.parse(payload);
          store.update(data => {
            if (data.worlds.some(w => w.id === next.id)) throw new RequestError('ワールドIDが重複しています', 409);
            data.worlds.push({ ...next, sample: false });
          });
          break;
        }
        case '/api/world/save': store.saveWorld(world.parse(payload), client); break;
        case '/api/world/delete': {
          const { id } = key.parse(payload);
          store.otherEditors(client, new Set([id]));
          store.update(data => { data.worlds = data.worlds.filter(w => w.id !== id || w.sample); }, false);
          store.lease(id, client, 'release');
          break;
        }
        case '/api/definition/save': {
          const next = definition.parse(payload);
          store.otherEditors(client, new Set(store.snapshot().worlds.filter(w => w.placements.some(p => p.definition === next.id)).map(w => w.id)));
          store.update(data => changeDefinition(data, next));
          break;
        }
        case '/api/definition/delete': {
          const { id, confirmed } = key.extend({ confirmed: z.boolean() }).parse(payload);
          store.otherEditors(client);
          store.update(data => {
            if (data.definitions.some(def => def.id === id && def.sample)) throw new RequestError('サンプルは読み取り専用です');
            if (!confirmed && data.worlds.some(w => w.placements.some(p => p.definition === id))) throw new RequestError('配置の削除確認が必要です', 409);
            data.definitions = data.definitions.filter(def => def.id !== id);
            data.drafts = data.drafts.filter(def => def.id !== id);
            for (const w of data.worlds) {
              w.placements = w.placements.filter(p => p.definition !== id);
              delete w.timers[id];
            }
          }, false);
          break;
        }
        case '/api/draft/save': {
          const next = editable.parse(payload);
          store.update(data => {
            if (data.definitions.some(def => def.id === next.id && def.sample)) throw new RequestError('サンプルは読み取り専用です');
            data.drafts = [...data.drafts.filter(draft => draft.id !== next.id), { ...next, sample: false, updated: Date.now() }];
          });
          break;
        }
        case '/api/draft/delete': {
          const { id } = key.parse(payload);
          store.update(data => { data.drafts = data.drafts.filter(draft => draft.id !== id); }, false);
          break;
        }
        case '/api/material/save': {
          const next = material.parse(payload);
          store.update(data => {
            if (data.materials.some(item => item.id === next.id && item.sample)) throw new RequestError('サンプルは読み取り専用です');
            data.materials = [...data.materials.filter(item => item.id !== next.id), { ...next, sample: false }];
          });
          break;
        }
        case '/api/material/delete': {
          const { id } = key.parse(payload);
          store.update(data => { data.materials = data.materials.filter(item => item.id !== id || item.sample); }, false);
          break;
        }
        case '/api/tag/save': {
          const next = tag.parse(payload);
          if (next.id === GROUND) throw new RequestError('基本地面タグは固定です');
          store.update(data => {
            if (data.tags.some(item => item.id !== next.id && item.usage === next.usage && tagNameKey(item.name) === tagNameKey(next.name)))
              throw new RequestError('同じ用途に同名のタグがあります', 409);
            const index = data.tags.findIndex(item => item.id === next.id);
            if (index === -1) data.tags.push(next); else data.tags[index] = next;
          }, false);
          break;
        }
        case '/api/tag/delete': {
          const { id } = key.parse(payload);
          if (id === GROUND) throw new RequestError('基本地面タグは削除できません');
          store.update(data => {
            const references = tagReferences(data, id);
            if (references.length) throw new RequestError(`参照中のタグは削除できません · ${references.length}件 · ${references.slice(0, 5).join('、')}`, 409);
            data.tags = data.tags.filter(item => item.id !== id);
          }, false);
          break;
        }
        case '/api/settings': {
          const next = settings.parse(payload);
          store.update(data => { data.settings = next; }, false);
          break;
        }
        case '/api/storage': store.move(z.object({ root: z.string().min(1).max(4096) }).parse(payload).root, client); break;
        default: throw new RequestError('該当する操作がありません', 404);
      }
      json(res, { ok: true });
    } catch (error) {
      if (error instanceof RequestError) json(res, { error: error.message }, error.status);
      else if (error instanceof ZodError) json(res, { error: error.issues.map(issue => `${issue.path.join('.')}: ${issue.message}`).join(' / ') }, 400);
      else if (error instanceof SyntaxError || error instanceof URIError) json(res, { error: '入力形式が不正です' }, 400);
      else {
        const code = (error as NodeJS.ErrnoException).code;
        console.error('保存・処理エラー', req.method, req.url?.split('?')[0], code ?? (error as Error).name, (error as Error).message);
        json(res, { error: code === 'ENOSPC' || code === 'SQLITE_FULL' ? '空き容量が不足しています' : '処理に失敗しました。サーバーログを確認してください' }, 500);
      }
    }
  });
}

export function seedGround(store: Store) {
  if (!store.snapshot().tags.length) store.update(data => { data.tags.push({ id: GROUND, name: '基本地面', usage: 'terrain' }); });
}
