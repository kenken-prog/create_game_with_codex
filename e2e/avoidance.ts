import { performance } from 'node:perf_hooks';
import { makeDefinition, makeWorld } from '../src/shared/model.ts';
import { makePlacement } from '../src/map/layout.ts';
import { Simulation } from '../src/map/simulation.ts';
import { tick } from '../src/map/clock.ts';

const actor = makeDefinition('entity');
const initial = makeWorld('重複・回避測定');
const seeded = (value: number) => () => ((value = (Math.imul(value, 1664525) + 1013904223) >>> 0) / 4294967296);
const positions = seeded(1401);
for (let i = 0; i < 100; i++) initial.placements.push(makePlacement(actor, { x: 950 + positions() * 140, y: 950 + positions() * 140 }, 0, i));
for (const avoidance of [false, true, true, false]) {
  const world = structuredClone(initial);
  const simulation = new Simulation(world, new Map([[actor.id, actor]]), new Map(), () => undefined, seeded(924), avoidance);
  const start = performance.now();
  for (let frame = 0; frame < 1800; frame++) { world.elapsed += tick; simulation.stepAgents(tick); }
  const ms = performance.now() - start;
  console.log(JSON.stringify({ avoidance, ms, perStep: ms / 1800, steps: 1800, entities: 100 }));
}
