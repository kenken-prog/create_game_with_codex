import { clamp } from '../shared/model.ts';
import type { Definition, Placed, Point, World } from '../shared/model.ts';
import { bound, distance, rotate } from './layout.ts';
import { body, boxAt, Navigation, Spatial } from './terrain.ts';
import type { Mask } from './terrain.ts';
import { route } from './path.ts';
import { withinBand } from './clock.ts';

type Individual = Placed & { state: NonNullable<Placed['state']> };
type Plan = { goal: Point; path: Point[]; invalid: boolean };
const intersect = (tags: string[], targets: string[]) => tags.some(tag => targets.includes(tag));
const individual = (p: Placed): p is Individual => !!p.state;
const point = (p: Point): Point => ({ x: p.x, y: p.y });

export class Simulation {
  nav: Navigation;
  plans = new Map<string, Plan>();
  pending = new Map<string, Point>();
  invalid = new Set<string>();
  private agents = new Spatial<Individual>();
  private nextSense = 0;
  private nextAvoid = 0;
  private neighbors = new Map<string, Point>();
  private individuals: Individual[] = [];
  private byId = new Map<string, Placed>();

  constructor(readonly world: World, public defs: Map<string, Definition>, private masks: Map<string, Mask>,
    private notify: (message: string) => void, private random = Math.random, public avoidance = true) {
    this.nav = new Navigation(world, defs, masks);
    this.invalidate();
  }
  invalidate() {
    this.nav = new Navigation(this.world, this.defs, this.masks);
    this.plans.clear();
    this.pending.clear();
    this.nextSense = 0;
    this.nextAvoid = 0;
    this.byId = new Map(this.world.placements.map(p => [p.id, p]));
    this.individuals = this.world.placements.filter(individual);
  }
  issue(p: Placed, goal: Point) {
    const def = this.defs.get(p.definition);
    if (!p.state || !def || !def.entity.speed || !p.state.speedFactor) { this.notify('移動速度が0です'); return; }
    if (!this.nav.allows(p, def, goal)) { this.notify('目的地に到達できません'); return; }
    p.state.command = point(goal);
    this.nextSense = 0;
  }
  private near(p: Individual, radius: number) {
    return this.agents.near(boxAt(p, radius));
  }
  private applyAvoidance(agents: Individual[]) {
    this.neighbors.clear();
    if (!this.avoidance) return;
    for (const p of agents) {
      if (!p.state.moving) continue;
      let x = 0, y = 0, count = 0;
      for (const q of this.near(p, 24)) {
        if (p === q) continue;
        const range = distance(p, q);
        if (!range || range > 24) continue;
        const force = (24 - range) / 24;
        x += (p.x - q.x) / range * force;
        y += (p.y - q.y) / range * force;
        if (++count === 8) break;
      }
      if (count) this.neighbors.set(p.id, { x: x / count, y: y / count });
    }
  }
  private target(p: Individual, tags: string[], sight: number) {
    if (!tags.length || !sight) return undefined;
    let best: Individual | undefined, bestDistance = sight;
    for (const other of this.near(p, sight)) {
      if (p === other || !intersect(tags, this.defs.get(other.definition)?.tags ?? [])) continue;
      const d = distance(p, other);
      if (d < bestDistance || (d === bestDistance && (!best || other.id < best.id))) { best = other; bestDistance = d; }
    }
    return best;
  }
  private delay(def: Definition) {
    return 2 + 4 * (1 - def.entity.activity / 100) * (.5 + this.random() * .5);
  }
  private intent(p: Individual, def: Definition) {
    const e = def.entity, state = p.state, t = this.world.elapsed;
    const moving = e.speed * state.speedFactor > 0;
    let action: typeof state.action = 'Idle', goal: Point | null = null, target: string | null = null;
    const threat = moving ? this.target(p, e.flee, e.sight) : undefined;
    if (e.energy && state.energy <= 20) state.rest = true;
    if (!e.energy || state.energy >= 80) state.rest = false;
    if (threat) {
      action = 'Flee'; target = threat.id;
      const delta = { x: p.x - threat.x, y: p.y - threat.y };
      const dist = Math.hypot(delta.x, delta.y) || 1, displacement = Math.min(180, Math.max(30, e.sight - dist + 18));
      for (const angle of [0, -40, 40, -85, 85, 180]) {
        const dir = rotate(delta.x / dist * displacement || (delta.y ? 0 : displacement), delta.y / dist * displacement, angle);
        const candidate = bound({ x: p.x + dir.x, y: p.y + dir.y }, this.world);
        if (this.nav.allows(p, def, candidate) && distance(candidate, threat) > distance(p, threat)) { goal = candidate; break; }
      }
    } else if (moving && state.command) {
      action = 'MoveCommand'; goal = state.command;
    } else if (!withinBand(this.world.minute, e.hours)) action = 'Sleep';
    else if (state.rest) action = 'Rest';
    else if (moving) {
      const follow = this.target(p, e.follow, e.sight);
      const approach = follow || t < state.approachUntil ? undefined : this.target(p, e.approach, e.sight);
      const other = follow ?? approach;
      if (other) {
        action = follow ? 'Follow' : 'Approach'; target = other.id;
        const selfShape = body(p, def), otherShape = body(other, this.defs.get(other.definition)!);
        const buffer = (selfShape?.halfWidth ?? 0) + (otherShape?.halfWidth ?? 0) + 8;
        const reach = distance(p, other);
        const threshold = buffer + (follow && !state.moving ? 16 : 0);
        if (reach > threshold) {
          const factor = (reach - buffer) / reach;
          goal = { x: p.x + (other.x - p.x) * factor, y: p.y + (other.y - p.y) * factor };
        } else if (!follow) { state.approachUntil = t + 5; action = 'Idle'; }
      } else if (e.activity && state.action === 'Wander' && state.goal) {
        action = 'Wander'; goal = state.goal;
      } else if (e.activity && t >= state.wait) {
        for (let i = 0; i < 5; i++) {
          const angle = this.random() * Math.PI * 2, radius = 16 + 112 * this.random();
          const candidate = bound({ x: p.x + Math.cos(angle) * radius, y: p.y + Math.sin(angle) * radius }, this.world);
          if (distance(p, candidate) > 1 && this.nav.allows(p, def, candidate)) { goal = candidate; action = 'Wander'; break; }
        }
        if (!goal) state.wait = t + this.delay(def);
      }
    }
    if (state.action !== action || state.target !== target) { this.plans.delete(p.id); this.pending.delete(p.id); }
    state.action = action; state.target = target;
    state.goal = goal ? point(goal) : null;
    if (!goal) { this.plans.delete(p.id); this.pending.delete(p.id); return; }
    const plan = this.plans.get(p.id);
    if (!plan || distance(plan.goal, goal) > (action === 'MoveCommand' ? .001 : 12))
      this.pending.set(p.id, point(goal));
  }
  private resolvePlans() {
    let count = 0;
    for (const [id, goal] of this.pending) {
      if (count++ === 2) break;
      this.pending.delete(id);
      const p = this.byId.get(id);
      const def = p && this.defs.get(p.definition);
      if (!p || !p.state || !def) continue;
      const path = route(this.nav, p, def, goal);
      if (!path?.length) {
        if (p.state.action === 'MoveCommand') { p.state.command = null; this.notify('目的地に到達できません'); }
        else if (p.state.action === 'Approach') p.state.approachUntil = this.world.elapsed + 5;
        p.state.wait = this.world.elapsed + this.delay(def);
        p.state.goal = null;
      }
      this.plans.set(id, { goal, path: path ?? [], invalid: !path });
    }
  }
  private move(p: Individual, def: Definition, dt: number) {
    const state = p.state;
    state.hp = Math.min(state.hp, def.entity.hp);
    state.moving = false;
    if (!def.entity.speed || !state.speedFactor || !this.plans.get(p.id)?.path.length) return;
    const plan = this.plans.get(p.id)!;
    const next = plan.path[0], remaining = distance(p, next);
    const length = def.entity.speed * state.speedFactor * this.nav.speed(p, def) * dt;
    let position = point(next);
    if (remaining > length) {
      const f = length / remaining, avoid = this.neighbors.get(p.id);
      position = { x: p.x + (next.x - p.x) * f, y: p.y + (next.y - p.y) * f };
      if (avoid) {
        const candidate = { x: position.x + avoid.x * length * .35, y: position.y + avoid.y * length * .35 };
        if (this.nav.segment(p, def, p, candidate)) position = candidate;
      }
    }
    if (!this.nav.segment(p, def, p, position)) {
      this.plans.delete(p.id);
      this.nextSense = 0;
      return;
    }
    const dx = position.x - p.x;
    if (Math.abs(dx) > .001) state.facing = dx < 0 ? -1 : 1;
    state.moving = distance(p, position) > .00001;
    p.x = position.x; p.y = position.y;
    if (remaining <= length) plan.path.shift();
    if (!plan.path.length) {
      state.goal = null;
      this.plans.delete(p.id);
      if (state.action === 'MoveCommand') state.command = null;
      if (state.action === 'Wander') state.wait = this.world.elapsed + this.delay(def);
    }
  }
  stepAgents(dt: number) {
    const agents = this.individuals;
    const t = this.world.elapsed;
    const sense = t >= this.nextSense, avoid = t >= this.nextAvoid;
    if (sense || avoid) {
      this.agents = new Spatial();
      for (const p of agents) this.agents.insert(boxAt(p, 0), p);
    }
    if (sense) {
      this.nextSense = t + .2 - 1e-8;
      const invalid = new Set<string>();
      for (const p of agents) {
        const def = this.defs.get(p.definition);
        if (!def) continue;
        if (!this.nav.allows(p, def, p)) {
          invalid.add(p.id);
          p.state.moving = false;
          this.plans.delete(p.id); this.pending.delete(p.id);
        } else this.intent(p, def);
      }
      if ([...invalid].some(id => !this.invalid.has(id))) this.notify(`通行できない位置にいる個体 ${invalid.size} 体`);
      this.invalid = invalid;
    }
    if (avoid) { this.nextAvoid = t + .1 - 1e-8; this.applyAvoidance(agents); }
    this.resolvePlans();
    for (const p of agents) {
      const def = this.defs.get(p.definition);
      if (!def) continue;
      if (!this.invalid.has(p.id)) this.move(p, def, dt);
      p.state.energy = def.entity.energy ? clamp(p.state.energy + (p.state.moving ? -2 : 4) * dt, 0, 100) : 100;
    }
  }
}
