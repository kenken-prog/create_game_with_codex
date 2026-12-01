import { newId } from './model.ts';
import type { Catalog } from './model.ts';

const client = newId();
export const thumbnailUrl = (id: string) => `/api/thumb/${id}`;
export const imageUrl = (id: string) => `/api/png/${id}`;

export async function request<T>(path: string, payload?: unknown, binary = false, keepalive = false): Promise<T> {
  const init: RequestInit = payload === undefined ? {} : {
    method: 'POST', keepalive,
    headers: { 'x-sandbox-client': client, 'content-type': binary ? 'application/octet-stream' : 'application/json' },
    body: binary ? payload as Blob : JSON.stringify(payload),
  };
  const res = await fetch(`/api/${path}`, init);
  if (!res.ok) {
    const message = await res.json().then(data => String(data.error)).catch(() => `HTTP ${res.status}`);
    throw new Error(message);
  }
  return res.json() as Promise<T>;
}
export const loadCatalog = () => request<Catalog>('catalog');
export const send = (path: string, payload: unknown) => request<{ ok: boolean }>(path, payload);
export const upload = async (blob: Blob, role = 'i') => (await request<{ id: string }>(`png?role=${role}`, blob, true)).id;
export const exportUrl = (kind: 'element' | 'world' | 'backup', id = '') => `/api/export?kind=${kind}&id=${encodeURIComponent(id)}`;
export const message = (error: unknown) => error instanceof Error ? error.message : String(error);
