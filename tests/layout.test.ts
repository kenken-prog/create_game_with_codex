import { expect, it } from 'vitest';
import { alongSegment, compare, makePlacement, MapHistory, screenToWorld, worldToScreen, zoomAt } from '../src/map/layout.ts';
import { makeDefinition, makeWorld } from '../src/shared/model.ts';

it('keeps the unrounded coordinate under the cursor during zoom', () => {
  const point = { x: 12.5, y: 37.25 }, camera = { x: 20, y: -5, zoom: .8 };
  const screen = worldToScreen(point, camera);
  const result = screenToWorld(screen, zoomAt(camera, screen, 2));
  expect(result.x).toBeCloseTo(point.x);
  expect(result.y).toBeCloseTo(point.y);
});

it('uses the same stroke spacing across pointer event densities', () => {
  const start = { x: 0, y: 0 }, mid = { x: 11, y: 0 }, end = { x: 30, y: 0 };
  const first = alongSegment(start, mid, 7, 0);
  expect([...first.points, ...alongSegment(mid, end, 7, first.carry).points]).toEqual(alongSegment(start, end, 7, 0).points);
});

it('prioritizes z-index and preserves unrelated simulation fields in map history', () => {
  const def = makeDefinition('entity');
  const a = makePlacement(def, { x: 7, y: 80 }, 0, 1), b = makePlacement(def, { x: 7, y: 10 }, 0, 2);
  expect(compare(a, b)).toBeGreaterThan(0);
  b.z = 1;
  expect(compare(a, b)).toBeLessThan(0);
  const world = makeWorld();
  world.placements = [a, b];
  const history = new MapHistory();
  const edit = { placements: [{ id: a.id, before: structuredClone(a), after: { ...a, x: 12.5 } }] };
  history.apply(world, edit, true); history.record(edit);
  world.elapsed = 10; a.state!.energy = 39;
  history.step(world, false);
  expect(a.x).toBe(7); expect(a.state!.energy).toBe(39); expect(world.elapsed).toBe(10);
});
