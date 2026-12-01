import { ENTITY_LIMIT, STATIC_LIMIT, clamp, layers, newId } from '../shared/model.ts';
import type { Definition, Placed, Point, World } from '../shared/model.ts';

export type Camera = Point & { zoom: number };
export const screenToWorld = (p: Point, camera: Camera): Point => ({ x: (p.x - camera.x) / camera.zoom, y: (p.y - camera.y) / camera.zoom });
export const worldToScreen = (p: Point, camera: Camera): Point => ({ x: p.x * camera.zoom + camera.x, y: p.y * camera.zoom + camera.y });
export const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);
export function fit(world: World, width: number, height: number): Camera {
  const zoom = Math.min((width - 44) / world.width, (height - 44) / world.height, 4);
  return { x: (width - world.width * zoom) / 2, y: (height - world.height * zoom) / 2, zoom: Math.max(.015, zoom) };
}
export function zoomAt(camera: Camera, p: Point, factor: number): Camera {
  const target = screenToWorld(p, camera);
  const zoom = clamp(camera.zoom * factor, .015, 16);
  return { x: p.x - target.x * zoom, y: p.y - target.y * zoom, zoom };
}
export const compare = (a: Placed, b: Placed) => layers.indexOf(a.layer) - layers.indexOf(b.layer) || a.z - b.z ||
  (a.layer === 'normal' ? a.y - b.y : a.order - b.order) || (a.id < b.id ? -1 : a.id === b.id ? 0 : 1);
export const within = (p: Point, world: World) => p.x >= 0 && p.y >= 0 && p.x <= world.width && p.y <= world.height;
export const bound = (p: Point, world: World) => ({ x: clamp(p.x, 0, world.width), y: clamp(p.y, 0, world.height) });
export function rotate(x: number, y: number, degrees: number): Point {
  const angle = degrees * Math.PI / 180;
  const cos = Math.cos(angle), sin = Math.sin(angle);
  return { x: x * cos - y * sin, y: x * sin + y * cos };
}
export function visualLocal(point: Point, p: Placed, def: Definition) {
  const local = rotate((point.x - p.x) / p.scale, (point.y - p.y) / p.scale, -p.rotation);
  return p.tile ? local : { x: local.x + def.size.width * def.anchor.x, y: local.y + def.size.height * def.anchor.y };
}
export function visualHit(point: Point, p: Placed, def: Definition) {
  const local = visualLocal(point, p, def);
  const { width, height } = p.tile ?? def.size;
  return local.x >= 0 && local.y >= 0 && local.x < width && local.y < height;
}
export function visualBounds(p: Placed, def: Definition, padding = 0) {
  const d = p.tile ?? def.size;
  const x = p.tile ? 0 : -d.width * def.anchor.x;
  const y = p.tile ? 0 : -d.height * def.anchor.y;
  const corners = [[x, y], [x + d.width, y], [x, y + d.height], [x + d.width, y + d.height]].map(([x, y]) => rotate(x * p.scale, y * p.scale, p.rotation));
  return {
    left: p.x + Math.min(...corners.map(p => p.x)) - padding, right: p.x + Math.max(...corners.map(p => p.x)) + padding,
    top: p.y + Math.min(...corners.map(p => p.y)) - padding, bottom: p.y + Math.max(...corners.map(p => p.y)) + padding,
  };
}
export function makePlacement(def: Definition, point: Point, elapsed: number, order: number, random = Math.random, scale?: number): Placed {
  const e = def.entity;
  const entity = def.kind === 'entity';
  const variation = (percent: number) => percent ? 1 + (random() * 2 - 1) * percent / 100 : 1;
  return {
    ...point, id: newId(), definition: def.id, rotation: 0, scale: clamp(scale ?? (entity ? variation(e.sizeVariation) : 1), .05, 20),
    layer: def.kind === 'terrain' ? 'terrain' : 'normal', z: 0, order, created: elapsed,
    state: entity ? { hp: e.hp, energy: 100, action: 'Idle', moving: false, facing: 1, center: { ...point },
      speedFactor: variation(e.speedVariation), goal: null, command: null, target: null, wait: elapsed + 2, rest: false, approachUntil: 0 } : undefined,
  };
}
export function capacity(world: World, entity: boolean) {
  const dynamic = world.placements.reduce((sum, p) => sum + Number(!!p.state), 0);
  return entity ? ENTITY_LIMIT - dynamic : STATIC_LIMIT - (world.placements.length - dynamic);
}

type Change = { id: string; before?: Placed; after?: Placed; replace?: boolean };
type Size = Pick<World, 'width' | 'height'>;
export type MapEdit = { placements: Change[]; geometry?: { before: Size; after: Size } };
export class MapHistory {
  undo: MapEdit[] = [];
  redo: MapEdit[] = [];
  record(edit: MapEdit) {
    this.undo.push(edit);
    if (this.undo.length > 50) this.undo.shift();
    this.redo = [];
  }
  step(world: World, forward: boolean) {
    const from = forward ? this.redo : this.undo, to = forward ? this.undo : this.redo;
    const edit = from.pop();
    if (!edit) return 0;
    to.push(edit);
    return this.apply(world, edit, forward);
  }
  apply(world: World, edit: MapEdit, forward: boolean) {
    const size = edit.geometry && (forward ? edit.geometry.after : edit.geometry.before);
    const data = new Map(world.placements.map(placed => [placed.id, placed]));
    let entities = world.placements.reduce((sum, p) => sum + Number(!!p.state), 0);
    let ignored = 0;
    if (size) {
      const removed = new Set(edit.placements.filter(diff => !(forward ? diff.after : diff.before)).map(diff => diff.id));
      if (world.placements.some(p => !removed.has(p.id) && (p.x > size.width || p.y > size.height))) return 1;
      Object.assign(world, size);
    }
    for (const diff of edit.placements) {
      const old = forward ? diff.before : diff.after;
      const next = forward ? diff.after : diff.before;
      const current = data.get(diff.id);
      if (!next) {
        if (!data.delete(diff.id)) ignored++;
        else if (current?.state) entities--;
      } else if (old && !current) ignored++;
      else if (!within(next, world)) ignored++;
      else if (current && old && !diff.replace) {
        const change: Partial<Placed> = {};
        for (const key of ['x', 'y', 'scale', 'rotation', 'layer', 'order', 'z', 'tile'] as const) {
          if (old[key] !== next[key]) Object.assign(change, { [key]: next[key] });
        }
        Object.assign(current, change);
        if (current.state && (change.x !== undefined || change.y !== undefined)) {
          Object.assign(current.state, { center: { x: current.x, y: current.y }, command: null, goal: null, moving: false });
        }
      } else {
        if (!current && (next.state ? entities >= ENTITY_LIMIT : data.size - entities >= STATIC_LIMIT)) { ignored++; continue; }
        if (!current && next.state) entities++;
        data.set(diff.id, structuredClone(next));
      }
    }
    const result = [...data.values()];
    world.placements = result;
    return ignored;
  }
}
export function alongSegment(last: Point, next: Point, interval: number, carry: number) {
  const length = distance(last, next), points: Point[] = [];
  for (let offset = interval - carry; offset <= length && offset > 0; offset += interval)
    points.push({ x: last.x + (next.x - last.x) * offset / length, y: last.y + (next.y - last.y) * offset / length });
  return { points, carry: (length + carry) % interval };
}
