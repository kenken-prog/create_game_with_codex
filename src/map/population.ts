import { ENTITY_LIMIT, STATIC_LIMIT } from '../shared/model.ts';
import type { Definition, Placed, World } from '../shared/model.ts';
import { withinBand } from './clock.ts';
import { makePlacement } from './layout.ts';
import { body, bodyBounds, overlaps, Spatial } from './terrain.ts';
import type { Simulation } from './simulation.ts';

export class Population {
  constructor(private sim: Simulation, private random = Math.random) {}
  step() {
    const { world, defs } = this.sim;
    let changes = false;
    const removed = new Set<string>();
    for (const p of world.placements) {
      const expiry = defs.get(p.definition)?.despawn;
      if (expiry && world.elapsed - p.created + 1e-8 >= expiry) removed.add(p.id);
    }
    if (removed.size) {
      world.placements = world.placements.filter(p => !removed.has(p.id));
      for (const p of world.placements) if (p.state?.target && removed.has(p.state.target)) p.state.target = null;
      this.sim.invalidate();
      changes = true;
    }
    const due: Definition[] = [];
    for (const def of defs.values()) {
      if (def.kind === 'terrain' || !def.spawn.enabled) { delete world.timers[def.id]; continue; }
      const at = world.timers[def.id] ?? (world.timers[def.id] = world.elapsed + def.spawn.interval);
      if (world.elapsed + 1e-8 >= at) {
        world.timers[def.id] = world.elapsed + def.spawn.interval;
        if (withinBand(world.minute, def.spawn.hours)) due.push(def);
      }
    }
    if (!due.length) return changes;
    const counts = new Map<string, number>();
    let entities = 0, order = 0;
    for (const p of world.placements) {
      counts.set(p.definition, (counts.get(p.definition) ?? 0) + 1);
      entities += Number(!!p.state);
      order = Math.max(order, p.order);
    }
    let statics = world.placements.length - entities;
    let occupied: Spatial<NonNullable<ReturnType<typeof body>>> | null = null;
    const index = (p: Placed) => {
      const def = defs.get(p.definition);
      const hit = def && body(p, def);
      if (hit) occupied!.insert(bodyBounds(hit), hit);
    };
    for (const def of due) {
      const count = counts.get(def.id) ?? 0;
      const { spawn } = def;
      const dynamic = def.kind === 'entity';
      const limit = Math.min(spawn.count, spawn.max - count, dynamic ? ENTITY_LIMIT - entities : STATIC_LIMIT - statics);
      if (limit <= 0 || this.random() * 100 >= spawn.chance) continue;
      for (let i = 0; i < limit; i++) {
        const solid = !dynamic && def.collision.kind !== 'none';
        if (solid && !occupied) { occupied = new Spatial(); world.placements.forEach(index); }
        const p = this.create(world, def, ++order, placed => {
          if (!solid) return true;
          const hit = body(placed, def)!;
          return ![...occupied!.near(bodyBounds(hit))].some(other => overlaps(other, hit));
        });
        if (!p) continue;
        world.placements.push(p);
        if (occupied) index(p);
        if (dynamic) entities++; else statics++;
        if (solid) this.sim.invalidate();
        changes = true;
      }
    }
    if (changes) this.sim.invalidate();
    return changes;
  }
  private create(world: World, def: Definition, order: number, clear: (p: Placed) => boolean) {
    for (let attempt = 0; attempt < 30; attempt++) {
      const point = { x: this.random() * world.width, y: this.random() * world.height };
      const tags = this.sim.nav.surface(point).tags;
      if (def.spawn.terrain.length && !def.spawn.terrain.some(tag => tags.includes(tag))) continue;
      const p = makePlacement(def, point, world.elapsed, order, this.random);
      if (def.kind === 'object' && def.collision.kind === 'none') return p;
      if (this.sim.nav.allows(p, def, p) && clear(p)) return p;
    }
    return null;
  }
}

export function advance(world: World, sim: Simulation, population: Population, dt: number) {
  world.elapsed += dt;
  if (!world.fixed) world.minute = (world.minute + 1440 * dt / world.day) % 1440;
  const changed = population.step();
  sim.stepAgents(dt);
  return changed;
}
