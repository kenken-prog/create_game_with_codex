import { expect, it } from 'vitest';
import { Clock, nightAlpha, speeds, tick } from '../src/map/clock.ts';
import { makeDefinition, makeWorld } from '../src/shared/model.ts';
import { makePlacement } from '../src/map/layout.ts';
import { Population, advance } from '../src/map/population.ts';
import { Simulation } from '../src/map/simulation.ts';

it('runs the five speeds, clamps the updates per frame, and ignores a hidden-tab gap', () => {
  for (const speed of speeds) {
    const clock = new Clock();
    let elapsed = 0;
    for (let frame = 0; frame <= 60; frame++) clock.frame(frame * 1000 / 60, speed, dt => elapsed += dt);
    expect(elapsed).toBeCloseTo(speed);
    expect(clock.frame(1100, 5, () => undefined)).toBeLessThanOrEqual(10);
    expect(clock.frame(9100, 5, () => undefined)).toBe(10);
    clock.reset();
    expect(clock.frame(20_000, 5, () => undefined)).toBe(0);
  }
  expect(nightAlpha(360)).toBe(.225);
  expect(nightAlpha(660)).toBe(0);
});
it('spawns only within the time/terrain and per-definition cap and removes both kinds by age', () => {
  const world = makeWorld('time', 256, 256);
  world.fixed = true;
  const def = makeDefinition('object'), dog = makeDefinition('entity');
  Object.assign(def.spawn, { enabled: true, interval: 1, chance: 100, count: 3, max: 3, terrain: ['ground'], hours: { mode: 'night', start: 1080, end: 360 } });
  Object.assign(dog.spawn, { enabled: true, interval: 1, chance: 100, max: 2 });
  def.despawn = 3; dog.despawn = 4;
  const hand = makePlacement(def, { x: 64, y: 64 }, 0, 0);
  world.placements = [hand];
  const sim = new Simulation(world, new Map([[def.id, def], [dog.id, dog]]), new Map(), () => undefined, () => .5);
  const population = new Population(sim, () => .5);
  const run = (count: number) => { for (let n = 0; n < count; n++) advance(world, sim, population, tick); };
  run(35);
  expect(world.placements.filter(p => p.definition === def.id)).toHaveLength(1);
  world.minute = 1200;
  run(33);
  expect(world.placements.filter(p => p.definition === def.id)).toHaveLength(3);
  expect(world.placements.filter(p => p.definition === dog.id)).toHaveLength(2);
  expect(world.minute).toBe(1200);
  def.spawn.enabled = false; dog.spawn.enabled = false;
  run(130);
  expect(world.placements).toHaveLength(0);
});
