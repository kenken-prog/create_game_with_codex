import { expect, it } from 'vitest';
import { makeDefinition, makeWorld } from '../src/shared/model.ts';
import { makePlacement } from '../src/map/layout.ts';
import { Simulation } from '../src/map/simulation.ts';
import { withinBand } from '../src/map/clock.ts';

it('evaluates wraparound time bands and excludes the ending boundary', () => {
  const band = { mode: 'custom', start: 1200, end: 180 } as const;
  expect(withinBand(1200, band)).toBe(true);
  expect(withinBand(0, band)).toBe(true);
  expect(withinBand(180, band)).toBe(false);
});

it('preserves the command during flee, then honors it before sleep', () => {
  const world = makeWorld(), dog = makeDefinition('entity'), threat = makeDefinition('entity');
  dog.entity.flee = ['threat']; dog.entity.hours.mode = 'night'; threat.tags.push('threat'); threat.entity.speed = 0;
  const p = makePlacement(dog, { x: 100, y: 100 }, 0, 0), other = makePlacement(threat, { x: 120, y: 100 }, 0, 1);
  world.placements = [p, other];
  const sim = new Simulation(world, new Map([[dog.id, dog], [threat.id, threat]]), new Map(), () => undefined, () => .5);
  sim.issue(p, { x: 155, y: 120 });
  sim.stepAgents(1 / 30);
  expect(p.state!.action).toBe('Flee');
  expect(p.state!.command?.x).toBe(155);
  other.x = 800;
  world.elapsed += .2;
  sim.stepAgents(1 / 30);
  expect(p.state!.action).toBe('MoveCommand');
  expect(other.x).toBe(800);
});

it('keeps the rest hysteresis and stops a speed-zero entity', () => {
  const world = makeWorld(), def = makeDefinition('entity');
  def.entity.speed = 0;
  const p = makePlacement(def, { x: 100, y: 100 }, 0, 0);
  p.state!.energy = 19;
  world.placements = [p];
  const sim = new Simulation(world, new Map([[def.id, def]]), new Map(), () => undefined);
  sim.issue(p, { x: 200, y: 200 });
  sim.stepAgents(.2);
  expect(p.state!.command).toBeNull();
  expect(p.state!.action).toBe('Rest');
  world.elapsed += .3; p.state!.energy = 79;
  sim.stepAgents(.1);
  expect(p.state!.action).toBe('Rest');
  world.elapsed += .3; p.state!.energy = 80;
  sim.stepAgents(.1);
  expect(p.state!.action).toBe('Idle');
  expect([p.x, p.y]).toEqual([100, 100]);
});
