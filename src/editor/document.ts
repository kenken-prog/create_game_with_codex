import { imageUrl, upload } from '../shared/api.ts';
import { blankArt, newId } from '../shared/model.ts';
import type { Art } from '../shared/model.ts';
import { raster, resize } from './pixels.ts';
import type { Raster } from './pixels.ts';

type Layer = Omit<Art['layers'][number], 'image'> & { pixels: Raster; key?: string };
export type Document = {
  width: number; height: number; layers: Layer[];
  reference: (NonNullable<Art['reference']> & { bitmap: CanvasImageSource }) | null;
  direct?: { key: string; pixels: Raster };
};
export const newLayer = (width: number, height: number, index: number, pixels = raster(width, height)): Layer =>
  ({ id: newId(), name: `レイヤー ${index}`, visible: true, locked: false, opacity: 1, pixels });
export const newDocument = (width = 64, height = 64): Document => ({ width, height, layers: [newLayer(width, height, 1)], reference: null });

export function canvas(width: number, height: number) {
  const element = document.createElement('canvas');
  element.width = width; element.height = height;
  return element;
}
export function context(element: HTMLCanvasElement) {
  const context = element.getContext('2d', { willReadFrequently: true })!;
  context.imageSmoothingEnabled = false;
  return context;
}
export const bitmap = async (src: string | Blob) => {
  const blob = typeof src === 'string' ? await fetch(src).then(response => {
    if (!response.ok) throw new Error('画像を読み込めません');
    return response.blob();
  }) : src;
  return createImageBitmap(blob);
};
export function toRaster(image: CanvasImageSource, width: number, height: number): Raster {
  const ctx = context(canvas(width, height));
  ctx.drawImage(image, 0, 0, width, height);
  return { width, height, data: ctx.getImageData(0, 0, width, height).data };
}
export function drawPixels(image: Raster, element = canvas(image.width, image.height)) {
  context(element).putImageData(new ImageData(image.data, image.width, image.height), 0, 0);
  return element;
}
export const pngBlob = (element: HTMLCanvasElement) => new Promise<Blob>((resolve, reject) =>
  element.toBlob(blob => blob ? resolve(blob) : reject(new Error('PNGを作成できません')), 'image/png'));

export async function loadDocument(art: Art): Promise<Document> {
  const { width, height } = art;
  const layers = await Promise.all(art.layers.map(async ({ image, ...layer }) => {
    const source = await bitmap(imageUrl(image));
    try { return { ...layer, key: image, pixels: toRaster(source, width, height) }; }
    finally { source.close(); }
  }));
  let reference: Document['reference'] = null;
  if (art.reference) {
    const source = await bitmap(imageUrl(art.reference.image));
    const preview = canvas(source.width, source.height);
    context(preview).drawImage(source, 0, 0);
    source.close();
    reference = { ...art.reference, bitmap: preview };
  }
  if (!layers.length && art.image) {
    const source = await bitmap(imageUrl(art.image));
    try { return { width, height, layers, reference, direct: { key: art.image, pixels: toRaster(source, width, height) } }; }
    finally { source.close(); }
  }
  return { width, height, layers: layers.length ? layers : [newLayer(width, height, 1)], reference };
}
const paintSurfaces = new WeakMap<HTMLCanvasElement, HTMLCanvasElement>();
export function paintDocument(doc: Document, destination = canvas(doc.width, doc.height), showReference = false) {
  const ctx = context(destination);
  ctx.clearRect(0, 0, doc.width, doc.height);
  if (showReference && doc.reference) {
    const ref = doc.reference;
    ctx.save();
    ctx.globalAlpha = ref.opacity;
    ctx.translate(ref.x, ref.y);
    ctx.rotate(ref.rotation * Math.PI / 180);
    ctx.scale(ref.scale, ref.scale);
    ctx.drawImage(ref.bitmap, 0, 0);
    ctx.restore();
  }
  let scratch = paintSurfaces.get(destination);
  if (!scratch || scratch.width !== doc.width || scratch.height !== doc.height) {
    scratch = canvas(doc.width, doc.height);
    paintSurfaces.set(destination, scratch);
  }
  if (doc.direct) ctx.drawImage(drawPixels(doc.direct.pixels, scratch), 0, 0);
  for (const layer of doc.layers) if (layer.visible) {
    ctx.globalAlpha = layer.opacity;
    ctx.drawImage(drawPixels(layer.pixels, scratch), 0, 0);
  }
  ctx.globalAlpha = 1;
  return destination;
}

const saved = new WeakMap<Raster, Map<string, Promise<string>>>();
function savePixels(pixels: Raster, role: string) {
  const results = saved.get(pixels) ?? new Map();
  saved.set(pixels, results);
  const existing = results.get(role);
  if (existing) return existing;
  const next = pngBlob(drawPixels(pixels)).then(blob => upload(blob, role));
  results.set(role, next);
  void next.catch(() => results.delete(role));
  return next;
}
const documents = new WeakMap<Document, Map<boolean, Promise<Art>>>();
export function saveDocument(doc: Document, draft: boolean) {
  const records = documents.get(doc) ?? new Map<boolean, Promise<Art>>();
  documents.set(doc, records);
  const existing = records.get(draft);
  if (existing) return existing;
  const save = encodeDocument(doc, draft);
  records.set(draft, save);
  void save.catch(() => records.delete(draft));
  return save;
}

async function encodeDocument(doc: Document, draft: boolean): Promise<Art> {
  const result = blankArt(doc.width, doc.height);
  if (doc.reference) {
    const { image, x, y, scale, rotation, opacity } = doc.reference;
    result.reference = { image, x, y, scale, rotation, opacity };
  }
  const role = draft ? 'd' : 'l';
  result.layers = await Promise.all(doc.layers.map(async ({ pixels, key, ...properties }) =>
    ({ ...properties, image: key && (draft || !key.startsWith('d-')) ? key : await savePixels(pixels, role) })));
  if (doc.direct) result.image = doc.direct.key;
  else {
    const composite = paintDocument(doc);
    const bytes = context(composite).getImageData(0, 0, doc.width, doc.height).data;
    if (bytes.some((value, index) => index % 4 === 3 && value)) result.image = await upload(await pngBlob(composite), draft ? 'd' : 'i');
  }
  return result;
}

export function resizeDocument(doc: Document, width: number, height: number, scale: boolean): Document {
  const layers = doc.direct ? [newLayer(doc.width, doc.height, 1, doc.direct.pixels)] : doc.layers;
  return { ...doc, direct: undefined, width, height,
    layers: layers.map(layer => ({ ...layer, key: undefined, pixels: resize(layer.pixels, width, height, scale) })) };
}

export async function readImage(file: File) {
  if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type) || file.size > 32 * 1024 * 1024)
    throw new Error('PNG・JPEG・WebP（32 MiB以下）を指定してください');
  const source = await bitmap(file).catch(() => { throw new Error('画像を読み込めません'); });
  try {
    const ratio = Math.min(1, 1024 / Math.max(source.width, source.height));
    const width = Math.max(1, Math.round(source.width * ratio));
    const height = Math.max(1, Math.round(source.height * ratio));
    return toRaster(source, width, height);
  } finally { source.close(); }
}
