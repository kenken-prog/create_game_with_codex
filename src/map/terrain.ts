import { GROUND } from '../shared/model.ts';
import type { Definition, Placed, Point, World } from '../shared/model.ts';
import { compare, distance, rotate, visualBounds, visualLocal, within } from './layout.ts';

type Bounds = { left: number; right: number; top: number; bottom: number };
export type Mask = { width: number; height: number; alpha: Uint8Array };
const cell = 64;
const cellKey = (x: number, y: number) => (x + 100000) * 200001 + y + 100000;
const grid = (x: number) => Math.floor(x / cell);
export class Spatial<T> {
  private cells = new Map<number, T[]>();
  private large: T[] = [];
  insert(box: Bounds, value: T) {
    const minX = grid(box.left), maxX = grid(box.right), minY = grid(box.top), maxY = grid(box.bottom);
    if ((maxX - minX + 1) * (maxY - minY + 1) > 256) { this.large.push(value); return; }
    for (let y = minY; y <= maxY; y++) for (let x = minX; x <= maxX; x++) {
      const key = cellKey(x, y);
      const found = this.cells.get(key);
      if (found) found.push(value); else this.cells.set(key, [value]);
    }
  }
  at(point: Point) { return this.large.length ? [...this.cells.get(cellKey(grid(point.x), grid(point.y))) ?? [], ...this.large] : this.cells.get(cellKey(grid(point.x), grid(point.y))) ?? []; }
  near(box: Bounds) {
    const hits = new Set(this.large);
    for (let y = grid(box.top); y <= grid(box.bottom); y++) for (let x = grid(box.left); x <= grid(box.right); x++)
      for (const item of this.cells.get(cellKey(x, y)) ?? []) hits.add(item);
    return hits;
  }
}
export const boxAt = (p: Point, radius: number): Bounds => ({ left: p.x - radius, right: p.x + radius, top: p.y - radius, bottom: p.y + radius });

type Body = { center: Point; halfWidth: number; halfHeight: number; angle: number; circle: boolean };
export function body(p: Placed, def: Definition, position: Point = p): Body | null {
  const s = def.collision;
  if (s.kind === 'none') return null;
  const rotated = rotate(s.x * p.scale, s.y * p.scale, p.rotation);
  return { center: { x: position.x + rotated.x, y: position.y + rotated.y },
    halfWidth: s.width * p.scale / 2, halfHeight: (s.kind === 'circle' ? s.width : s.height) * p.scale / 2,
    angle: p.rotation, circle: s.kind === 'circle' };
}
export function bodyBounds(body: Body) {
  if (body.circle) return boxAt(body.center, body.halfWidth);
  const axis = rotate(1, 0, body.angle);
  const dx = Math.abs(axis.x) * body.halfWidth + Math.abs(axis.y) * body.halfHeight;
  const dy = Math.abs(axis.y) * body.halfWidth + Math.abs(axis.x) * body.halfHeight;
  return { left: body.center.x - dx, right: body.center.x + dx, top: body.center.y - dy, bottom: body.center.y + dy };
}
export function overlaps(a: Body, b: Body) {
  if (a.circle && b.circle) return distance(a.center, b.center) < a.halfWidth + b.halfWidth;
  if (a.circle || b.circle) {
    const c = a.circle ? a : b, r = a.circle ? b : a;
    const p = rotate(c.center.x - r.center.x, c.center.y - r.center.y, -r.angle);
    return Math.hypot(Math.max(0, Math.abs(p.x) - r.halfWidth), Math.max(0, Math.abs(p.y) - r.halfHeight)) < c.halfWidth;
  }
  const axes = (shape: Body) => [rotate(1, 0, shape.angle), rotate(0, 1, shape.angle)];
  const aAxes = axes(a), bAxes = axes(b), dx = b.center.x - a.center.x, dy = b.center.y - a.center.y;
  const dot = (v: Point, w: Point) => v.x * w.x + v.y * w.y;
  return [...aAxes, ...bAxes].every(axis =>
    Math.abs(dx * axis.x + dy * axis.y) < a.halfWidth * Math.abs(dot(axis, aAxes[0])) + a.halfHeight * Math.abs(dot(axis, aAxes[1])) +
      b.halfWidth * Math.abs(dot(axis, bAxes[0])) + b.halfHeight * Math.abs(dot(axis, bAxes[1])));
}
const ground = { tags: [GROUND], speed: 1 };
export class Navigation {
  private terrain = new Spatial<{ p: Placed; def: Definition }>();
  private obstacles = new Spatial<{ id: string; body: Body }>();
  private hasTerrain = false;
  private hasObstacles = false;
  constructor(readonly world: World, defs: Map<string, Definition>, private masks: Map<string, Mask>) {
    for (const p of world.placements) {
      const def = defs.get(p.definition);
      if (!def) continue;
      if (def.kind === 'terrain') { this.terrain.insert(visualBounds(p, def), { p, def }); this.hasTerrain = true; }
      if (def.kind === 'object') {
        const shape = body(p, def);
        if (shape) { this.obstacles.insert(bodyBounds(shape), { id: p.id, body: shape }); this.hasObstacles = true; }
      }
    }
  }
  surface(point: Point) {
    let top: { p: Placed; def: Definition } | undefined;
    for (const candidate of this.terrain.at(point)) {
      if (top && compare(top.p, candidate.p) >= 0) continue;
      const { p, def } = candidate;
      const at = visualLocal(point, p, def);
      const { width, height } = p.tile ?? def.size;
      if (at.x < 0 || at.y < 0 || at.x >= width || at.y >= height) continue;
      const mask = this.masks.get(def.visuals.base.image ?? '');
      if (!mask) continue;
      const x = Math.min(mask.width - 1, Math.floor((at.x % def.size.width) / def.size.width * mask.width));
      const y = Math.min(mask.height - 1, Math.floor((at.y % def.size.height) / def.size.height * mask.height));
      if (mask.alpha[y * mask.width + x] >= 128) top = candidate;
    }
    return top?.def.terrain ?? ground;
  }
  allows(p: Placed, def: Definition, point: Point) {
    if (!within(point, this.world)) return false;
    const e = def.entity;
    const entity = def.kind === 'entity';
    if (entity && e.territory && p.state && distance(point, p.state.center) > e.radius) return false;
    const allowed = (point: Point) => !entity || e.allTerrain || this.surface(point).tags.some(tag => e.allowed.includes(tag));
    if (!allowed(point)) return false;
    const shape = body(p, def, point);
    if (!shape) {
      return !this.hasObstacles || !this.obstacles.at(point).some(item => overlaps(item.body,
        { center: point, halfWidth: .001, halfHeight: .001, angle: 0, circle: true }));
    }
    const ext = bodyBounds(shape);
    if (ext.left < 0 || ext.top < 0 || ext.right > this.world.width || ext.bottom > this.world.height) return false;
    if (this.hasObstacles) for (const item of this.obstacles.near(ext)) if (item.id !== p.id && overlaps(shape, item.body)) return false;
    if (!entity || e.allTerrain || !this.hasTerrain) return true;
    if (!allowed(shape.center)) return false;
    const lines = Math.min(10, Math.max(2, Math.ceil(Math.max(shape.halfWidth, shape.halfHeight) / 3)));
    for (let y = -lines; y <= lines; y++) for (let x = -lines; x <= lines; x++) {
      if (shape.circle && x * x + y * y > lines * lines) continue;
      const offset = rotate(x * shape.halfWidth / lines, y * shape.halfHeight / lines, shape.angle);
      if (!allowed({ x: shape.center.x + offset.x, y: shape.center.y + offset.y })) return false;
    }
    return true;
  }
  speed(p: Placed, def: Definition) {
    const surface = this.surface(p);
    const matches = surface.tags.map(tag => def.entity.terrainSpeed[tag]).filter(value => value !== undefined);
    return surface.speed * (matches.length ? Math.min(...matches) : 1);
  }
  segment(p: Placed, def: Definition, from: Point, to: Point) {
    const length = distance(from, to);
    const bounds = body(p, def, from);
    const radius = bounds ? Math.min(bounds.halfWidth, bounds.halfHeight) : 0;
    const samples = Math.max(1, Math.ceil(length / Math.max(.5, Math.min(4, radius / 2 || 1))));
    for (let i = 1; i <= samples; i++) {
      const k = i / samples;
      if (!this.allows(p, def, { x: from.x + (to.x - from.x) * k, y: from.y + (to.y - from.y) * k })) return false;
    }
    return true;
  }
}
