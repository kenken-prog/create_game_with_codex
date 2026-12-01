import { expect, it } from 'vitest';
import { bounds, copy, flood, line, maskFor, pixelAt, pixelPatch, plot, raster, shape, transform } from '../src/editor/pixels.ts';

it('draws integer lines and mirrored shapes without creating partial alpha', () => {
  const image = raster(16, 16);
  const place = (x: number, y: number) => plot(image, x, y, [1, 2, 3, 255], 1, undefined, true, true);
  line({ x: 1, y: 1 }, { x: 4, y: 4 }, place);
  shape(bounds({ x: 2, y: 5 }, { x: 5, y: 7 }), true, false, place);
  expect(pixelAt(image, 14, 14)[3]).toBe(255);
  expect([...image.data].every((value, i) => i % 4 !== 3 || value === 255 || value === 0)).toBe(true);
});

it('floods only four-connected matching pixels and respects masks', () => {
  const image = raster(16, 16);
  image.data.set([255, 12, 22, 0], 4);
  const mask = maskFor(image, [{ x: 0, y: 0 }, { x: 2, y: 1 }], false);
  plot(image, 2, 0, [2, 2, 2, 255], 1);
  flood(image, { x: 0, y: 0 }, [40, 40, 40, 255], 0, mask);
  expect(pixelAt(image, 1, 0)[0]).toBe(40);
  expect(pixelAt(image, 2, 0)[0]).toBe(2);
  expect(pixelAt(image, 3, 0)[3]).toBe(0);
  flood(image, { x: 1, y: 0 }, [0, 0, 0, 0], 0, mask);
  expect(pixelAt(image, 0, 0)[3]).toBe(0);
});

it('moves a selection and stores only the altered rectangle in history', () => {
  const image = raster(16, 16);
  plot(image, 1, 1, [2, 2, 2, 255], 1);
  const mask = maskFor(image, [{ x: 1, y: 1 }], false);
  const { output } = transform(image, mask, 2, 3, 0, 1, 1, false);
  expect(pixelAt(output, 3, 4)[3]).toBe(255);
  expect(pixelAt(output, 1, 1)[3]).toBe(0);
  const delta = pixelPatch(image, output)!;
  expect(delta.bytes).toBeLessThan(image.data.byteLength);
  expect(delta.apply(copy(output), false).data).toEqual(image.data);
});
