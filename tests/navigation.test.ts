import { expect, it } from 'vitest';
import { animationPose, stateImage, visibleState } from '../src/map/animation.ts';
import { makePlacement } from '../src/map/layout.ts';
import { Navigation } from '../src/map/terrain.ts';
import { route } from '../src/map/path.ts';
import { makeDefinition, makeWorld, presets } from '../src/shared/model.ts';

it('uses rotated and scaled top alpha masks independently of objects', () => {
  const base = makeDefinition('terrain'), water = makeDefinition('terrain'), dog = makeDefinition('entity');
  const world = makeWorld();
  base.visuals.base.image = 'base'; water.visuals.base.image = 'water';
  water.terrain = { tags: ['water'], speed: .5 }; dog.collision.kind = 'none';
  const a = makePlacement(base, { x: 100, y: 100 }, 0, 1);
  const b = { ...makePlacement(water, { x: 100, y: 100 }, 0, 2), rotation: 90, scale: 2 };
  world.placements = [a, b];
  const nav = new Navigation(world, new Map([[base.id, base], [water.id, water]]),
    new Map([['base', { width: 1, height: 1, alpha: Uint8Array.of(255) }], ['water', { width: 2, height: 1, alpha: Uint8Array.of(255, 0) }]]));
  const p = makePlacement(dog, { x: 100, y: 86 }, 0, 3);
  expect(nav.surface(p).tags).toEqual(['water']);
  expect(nav.allows(p, dog, p)).toBe(false);
  dog.entity.allowed.push('water');
  expect(nav.allows(p, dog, p)).toBe(true);
  expect(nav.speed(p, dog)).toBe(.5);
  expect(nav.surface({ x: 100, y: 110 }).tags).toEqual(['ground']);
});

it('routes around rectangular obstacles and refuses a goal inside one', () => {
  const wall = makeDefinition('object'), dog = makeDefinition('entity');
  wall.collision = { kind: 'rect', x: 0, y: 0, width: 24, height: 70 };
  const world = makeWorld('path', 128, 128);
  world.placements = [makePlacement(wall, { x: 64, y: 64 }, 0, 1)];
  const nav = new Navigation(world, new Map([[wall.id, wall]]), new Map());
  const p = makePlacement(dog, { x: 20, y: 64 }, 0, 2);
  const result = route(nav, p, dog, { x: 110, y: 64 })!;
  expect(result.length).toBeGreaterThan(1);
  let at = p;
  for (const next of result) { expect(nav.segment(p, dog, at, next)).toBe(true); at = { ...p, ...next }; }
  expect(route(nav, p, dog, { x: 64, y: 64 })).toBeNull();
});

it('applies all presets visually and preserves rise when deformation is zero', () => {
  const def = makeDefinition('entity');
  for (const preset of presets) {
    const pose = animationPose({ ...def.animations.idle, preset }, .17, 64);
    expect(Object.values(pose).every(Number.isFinite)).toBe(true);
  }
  expect(animationPose({ preset: 'bounce', period: 1, amplitude: 10, strength: 0 }, .5, 64)).toEqual({ x: 1, y: 1, rise: 6.4, angle: 0 });
  const p = makePlacement(def, { x: 30, y: 30 }, 0, 1);
  def.visuals.base.image = 'base';
  p.state!.action = 'Sleep';
  expect(visibleState(p)).toBe('sleep');
  expect(stateImage(def, p)).toBe('base');
});

it('checks a moving footprint across subpixel obstacles between samples', () => {
  const wall = makeDefinition('object'), mover = makeDefinition('entity');
  wall.collision = { kind: 'rect', x: 0, y: 0, width: .01, height: 40 };
  mover.collision = { kind: 'circle', x: 0, y: 0, width: .01, height: .01 };
  const world = makeWorld('thin', 128, 128);
  world.placements = [makePlacement(wall, { x: 64.21, y: 64 }, 0, 1)];
  const nav = new Navigation(world, new Map([[wall.id, wall]]), new Map());
  const p = makePlacement(mover, { x: 63, y: 64 }, 0, 2);
  expect(nav.segment(p, mover, p, { x: 66, y: 64 })).toBe(false);
  expect(nav.segment(p, mover, p, { x: 66, y: 92 })).toBe(false);
  expect(nav.segment(p, mover, { x: 63, y: 97 }, { x: 66, y: 97 })).toBe(true);
});
