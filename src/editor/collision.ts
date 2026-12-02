import { clamp } from '../shared/model.ts';
import type { Definition, Point } from '../shared/model.ts';
import { body } from '../map/terrain.ts';

export function anchorOffset(def: Definition) {
  return { x: def.anchor.x * def.size.width, y: def.anchor.y * def.size.height };
}
export function collisionInImage(def: Definition) {
  const { x, y } = anchorOffset(def);
  return body({ x, y, scale: 1, rotation: 0 }, def);
}
export function imageScale(def: Definition, image: { width: number; height: number }) {
  return { x: def.size.width / image.width, y: def.size.height / image.height };
}
export function moveAnchor(def: Definition, point: Point): Definition {
  const previous = anchorOffset(def);
  const x = clamp(point.x / def.size.width, 0, 1), y = clamp(point.y / def.size.height, 0, 1);
  return { ...def, anchor: { x, y }, collision: { ...def.collision,
    x: clamp(def.collision.x + previous.x - x * def.size.width, -8192, 8192),
    y: clamp(def.collision.y + previous.y - y * def.size.height, -8192, 8192) } };
}
export function setCollision(def: Definition, patch: Partial<Definition['collision']>): Definition {
  const next = { ...def.collision, ...patch };
  return { ...def, collision: { ...next, x: clamp(next.x, -8192, 8192), y: clamp(next.y, -8192, 8192),
    width: clamp(next.width, .01, 8192), height: clamp(next.height, .01, 8192) } };
}
