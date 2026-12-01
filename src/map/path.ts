import type { Definition, Placed, Point } from '../shared/model.ts';
import type { Navigation } from './terrain.ts';
import { distance } from './layout.ts';

type Node = { key: string; p: Point; cost: number; estimate: number; parent?: Node };
class Priority {
  private values: Node[] = [];
  push(node: Node) {
    const values = this.values;
    let index = values.length;
    values.push(node);
    while (index > 0) {
      const parent = (index - 1) >> 1;
      if (values[parent].estimate <= node.estimate) break;
      values[index] = values[parent]; index = parent;
    }
    values[index] = node;
  }
  pop() {
    const values = this.values, head = values[0], tail = values.pop();
    if (!tail || !values.length) return head;
    let index = 0;
    for (let child = 1; child < values.length; child = index * 2 + 1) {
      if (child + 1 < values.length && values[child + 1].estimate < values[child].estimate) child++;
      if (values[child].estimate >= tail.estimate) break;
      values[index] = values[child]; index = child;
    }
    values[index] = tail;
    return head;
  }
}

export function route(nav: Navigation, p: Placed, def: Definition, goal: Point): Point[] | null {
  if (!nav.allows(p, def, p) || !nav.allows(p, def, goal)) return null;
  if (nav.segment(p, def, p, goal)) return [goal];
  const step = 16, max = 1400;
  const open = new Priority(), seen = new Map<string, number>();
  const start = { key: 'start', p: { x: p.x, y: p.y }, cost: 0, estimate: distance(p, goal) };
  open.push(start);
  for (let visits = 0; visits < max; visits++) {
    const node = open.pop();
    if (!node) break;
    if ((seen.get(node.key) ?? Infinity) < node.cost) continue;
    if (distance(node.p, goal) < step * 2.2 && nav.segment(p, def, node.p, goal)) {
      const result = [goal];
      for (let at: Node | undefined = node; at?.parent; at = at.parent) result.push(at.p);
      return result.reverse();
    }
    const x = Math.round(node.p.x / step), y = Math.round(node.p.y / step);
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      if (!dx && !dy && node !== start) continue;
      const next = { x: (x + dx) * step, y: (y + dy) * step }, key = `${x + dx},${y + dy}`;
      const cost = node.cost + distance(node.p, next);
      if (cost >= (seen.get(key) ?? Infinity) || !nav.segment(p, def, node.p, next)) continue;
      seen.set(key, cost);
      open.push({ key, p: next, cost, estimate: cost + distance(next, goal), parent: node });
    }
  }
  return null;
}
