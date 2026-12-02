import { clamp } from '../shared/model.ts';
import type { Point } from '../shared/model.ts';

export type Pixel = [number, number, number, number];
export type Raster = { width: number; height: number; data: Uint8ClampedArray<ArrayBuffer> };
export type Box = { x: number; y: number; width: number; height: number };
export const raster = (width: number, height: number): Raster => ({ width, height, data: new Uint8ClampedArray(width * height * 4) });
export const copy = (image: Raster): Raster => ({ ...image, data: image.data.slice() });
export const rgba = (hex: string): Pixel => [1, 3, 5, 7].map(offset => parseInt(hex.slice(offset, offset + 2), 16)) as Pixel;
export const hex = (pixel: Pixel) => '#' + pixel.map(value => value.toString(16).padStart(2, '0')).join('');
export const pixelAt = (image: Raster, x: number, y: number) => Array.from(image.data.slice((y * image.width + x) * 4, (y * image.width + x) * 4 + 4)) as Pixel;
export const inside = (image: { width: number; height: number }, x: number, y: number) => x >= 0 && y >= 0 && x < image.width && y < image.height;

export function line(a: Point, b: Point, write: (x: number, y: number) => void) {
  let { x, y } = a;
  const dx = Math.abs(b.x - x), dy = -Math.abs(b.y - y);
  const sx = x < b.x ? 1 : -1, sy = y < b.y ? 1 : -1;
  let error = dx + dy;
  for (;;) {
    write(x, y);
    if (x === b.x && y === b.y) break;
    const twice = error * 2;
    if (twice >= dy) { error += dy; x += sx; }
    if (twice <= dx) { error += dx; y += sy; }
  }
}

export function bounds(a: Point, b: Point): Box {
  return { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), width: Math.abs(a.x - b.x) + 1, height: Math.abs(a.y - b.y) + 1 };
}
export function shape(box: Box, ellipse: boolean, fill: boolean, write: (x: number, y: number) => void) {
  const contains = (x: number, y: number) => x >= 0 && y >= 0 && x < box.width && y < box.height &&
    (!ellipse || ((x + .5 - box.width / 2) / (box.width / 2)) ** 2 + ((y + .5 - box.height / 2) / (box.height / 2)) ** 2 <= 1);
  for (let y = 0; y < box.height; y++) for (let x = 0; x < box.width; x++) {
    if (contains(x, y) && (fill || !contains(x - 1, y) || !contains(x + 1, y) || !contains(x, y - 1) || !contains(x, y + 1)))
      write(box.x + x, box.y + y);
  }
}

export function plot(image: Raster, x: number, y: number, color: Pixel, size: number, selection?: Uint8Array, mirrorX = false, mirrorY = false) {
  const radius = Math.floor(size / 2);
  for (let j = 0; j < size; j++) for (let i = 0; i < size; i++) {
    const px = x + i - radius, py = y + j - radius;
    const xs = mirrorX ? [px, image.width - px - 1] : [px];
    const ys = mirrorY ? [py, image.height - py - 1] : [py];
    for (const mx of xs) for (const my of ys) {
      const index = my * image.width + mx;
      if (inside(image, mx, my) && (!selection || selection[index])) image.data.set(color, index * 4);
    }
  }
}

export function flood(image: Raster, start: Point, color: Pixel, tolerance: number, selection?: Uint8Array) {
  const { width, height, data } = image;
  const seed = start.y * width + start.x;
  if (!inside(image, start.x, start.y) || (selection && !selection[seed])) return;
  const target = pixelAt(image, start.x, start.y);
  const queue = new Int32Array(width * height);
  const visited = new Uint8Array(queue.length);
  let end = 0;
  const add = (position: number) => {
    if (visited[position] || (selection && !selection[position])) return;
    visited[position] = 1;
    const offset = position * 4;
    if (!(target[3] === 0 && data[offset + 3] === 0) &&
      target.some((value, channel) => Math.abs(value - data[offset + channel]) > tolerance)) return;
    queue[end++] = position;
  };
  add(seed);
  for (let head = 0; head < end; head++) {
    const pos = queue[head];
    data.set(color, pos * 4);
    if (pos % width) add(pos - 1);
    if (pos % width < width - 1) add(pos + 1);
    if (pos >= width) add(pos - width);
    if (pos < (height - 1) * width) add(pos + width);
  }
}

export function maskFor({ width, height }: Pick<Raster, 'width' | 'height'>, points: Point[], lasso: boolean) {
  const mask = new Uint8Array(width * height);
  if (!points.length) return mask;
  if (!lasso) {
    const box = bounds(points[0], points.at(-1)!);
    const left = clamp(box.x, 0, width), right = clamp(box.x + box.width, 0, width);
    for (let y = Math.max(0, box.y); y < Math.min(height, box.y + box.height); y++)
      mask.fill(1, y * width + left, y * width + right);
    return mask;
  }
  if (points.length < 3) return mask;
  const edges = [];
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const [a, b] = points[i].y < points[j].y ? [points[i], points[j]] : [points[j], points[i]];
    const start = clamp(Math.ceil(a.y - .5), 0, height), end = clamp(Math.ceil(b.y - .5), 0, height);
    if (start < end) edges.push({ a, slope: (b.x - a.x) / (b.y - a.y), start, end });
  }
  if (!edges.length) return mask;
  edges.sort((a, b) => a.start - b.start);
  let active: typeof edges = [], next = 0;
  for (let y = edges[0].start; y < height && (active.length || next < edges.length); y++) {
    active = active.filter(edge => edge.end > y);
    while (next < edges.length && edges[next].start === y) active.push(edges[next++]);
    const crossings = active.map(edge => edge.a.x + (y + .5 - edge.a.y) * edge.slope).sort((a, b) => a - b);
    for (let i = 0; i + 1 < crossings.length; i += 2)
      mask.fill(1, y * width + clamp(Math.ceil(crossings[i] - .5), 0, width), y * width + clamp(Math.ceil(crossings[i + 1] - .5), 0, width));
  }
  return mask;
}

export function fillMask(image: Raster, mask: Uint8Array, color: Pixel, selection?: Uint8Array) {
  for (let i = 0; i < mask.length; i++) if (mask[i] && (!selection || selection[i])) image.data.set(color, i * 4);
}

export function maskBox(raster: Raster, mask: Uint8Array): Box | null {
  let left = raster.width, top = raster.height, right = -1, bottom = -1;
  for (let i = 0; i < mask.length; i++) if (mask[i]) {
    const x = i % raster.width, y = Math.floor(i / raster.width);
    left = Math.min(x, left); top = Math.min(y, top); right = Math.max(x, right); bottom = Math.max(y, bottom);
  }
  return right < 0 ? null : bounds({ x: left, y: top }, { x: right, y: bottom });
}

export function transform(image: Raster, mask: Uint8Array, dx: number, dy: number, angle: number, sx: number, sy: number, duplicate: boolean) {
  const box = maskBox(image, mask);
  const output = copy(image);
  const next = new Uint8Array(mask.length);
  if (!box) return { output, mask: next };
  if (!duplicate) for (let i = 0; i < mask.length; i++) if (mask[i]) output.data.fill(0, i * 4, i * 4 + 4);
  const cx = box.x + box.width / 2, cy = box.y + box.height / 2;
  const cos = Math.cos(angle * Math.PI / 180), sin = Math.sin(angle * Math.PI / 180);
  for (let y = 0; y < image.height; y++) for (let x = 0; x < image.width; x++) {
    const tx = x + .5 - cx - dx, ty = y + .5 - cy - dy;
    const px = Math.floor(cx + (tx * cos + ty * sin) / sx);
    const py = Math.floor(cy + (-tx * sin + ty * cos) / sy);
    if (!inside(image, px, py) || !mask[py * image.width + px]) continue;
    const index = y * image.width + x;
    next[index] = 1;
    output.data.set(image.data.subarray((py * image.width + px) * 4, (py * image.width + px) * 4 + 4), index * 4);
  }
  return { output, mask: next };
}

export function resize(image: Raster, width: number, height: number, scale: boolean) {
  const next = raster(width, height);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const px = scale ? Math.floor(x * image.width / width) : x;
    const py = scale ? Math.floor(y * image.height / height) : y;
    if (!inside(image, px, py)) continue;
    const index = (py * image.width + px) * 4;
    next.data.set(image.data.subarray(index, index + 4), (y * width + x) * 4);
  }
  return next;
}

export function pixelPatch(before: Raster, after: Raster) {
  let left = before.width, top = before.height, right = -1, bottom = -1;
  for (let i = 0; i < before.data.length; i += 4) {
    if (before.data[i] === after.data[i] && before.data[i + 1] === after.data[i + 1] &&
        before.data[i + 2] === after.data[i + 2] && before.data[i + 3] === after.data[i + 3]) continue;
    const x = i / 4 % before.width, y = Math.floor(i / 4 / before.width);
    left = Math.min(x, left); top = Math.min(y, top); right = Math.max(x, right); bottom = Math.max(y, bottom);
  }
  if (right < 0) return null;
  const width = (right - left + 1) * 4, rows = bottom - top + 1;
  const capture = (source: Raster) => {
    const chunk = new Uint8ClampedArray(width * rows);
    for (let row = 0; row < rows; row++) {
      const start = ((row + top) * source.width + left) * 4;
      chunk.set(source.data.subarray(start, start + width), row * width);
    }
    return chunk;
  };
  const old = capture(before), next = capture(after);
  return { bytes: old.byteLength + next.byteLength, apply(source: Raster, redo: boolean) {
    const output = copy(source), chunk = redo ? next : old;
    for (let row = 0; row < rows; row++)
      output.data.set(chunk.subarray(row * width, (row + 1) * width), ((row + top) * source.width + left) * 4);
    return output;
  } };
}
