import { z } from 'zod';

export const GROUND = 'ground';
export const MAP_MIN = 128;
export const MAP_MAX = 8192;
export const STATIC_LIMIT = 5000;
export const ENTITY_LIMIT = 500;
export const newId = () => globalThis.crypto.randomUUID();
export const id = z.string().regex(/^[a-zA-Z0-9_-]{1,80}$/).refine(key => !Object.hasOwn(Object.prototype, key), 'IDが不正です');
const text = z.string().max(120);
const named = text.trim().min(1);
const range = (min: number, max: number) => z.number().min(min).max(max);
const integer = (min: number, max: number) => range(min, max).int();
const tags = z.array(id).max(128);
const color = z.string().regex(/^#[a-f\d]{6}$/i);
export const imageId = z.string().regex(/^[ild]-[a-f0-9]{64}$/);
export const point = z.object({ x: z.number(), y: z.number() });
export const dimensions = z.object({ width: integer(16, 1024), height: integer(16, 1024) });
export const kinds = ['terrain', 'object', 'entity'] as const;
export const bands = ['always', 'day', 'night', 'custom'] as const;
export const timeBand = z.object({ mode: z.enum(bands), start: integer(0, 1439), end: integer(0, 1439) })
  .refine(band => band.mode !== 'custom' || band.start !== band.end, '開始と終了は異なる時刻を指定');
export const states = ['idle', 'move', 'rest', 'sleep'] as const;
export const presets = ['none', 'bounce', 'walk', 'jelly', 'sway', 'float', 'breathe'] as const;
const animation = z.object({ preset: z.enum(presets), period: range(0.1, 10), amplitude: range(0, 100), strength: range(0, 100) });
const shape = z.object({ kind: z.enum(['none', 'circle', 'rect']), x: range(-8192, 8192), y: range(-8192, 8192), width: range(0.01, 8192), height: range(0.01, 8192) });
const layer = z.object({ id, name: named, image: imageId, visible: z.boolean(), locked: z.boolean(), opacity: range(0, 1) });
const reference = z.object({ image: imageId, x: range(-4096, 4096), y: range(-4096, 4096), scale: range(0.05, 20), rotation: range(-180, 180), opacity: range(0, 1) });
export const art = dimensions.extend({ image: imageId.nullable(), layers: z.array(layer).max(10), reference: reference.nullable() });
const visuals = z.object({ base: art, idle: art.optional(), move: art.optional(), rest: art.optional(), sleep: art.optional() });
const spawn = z.object({ enabled: z.boolean(), terrain: tags, hours: timeBand, interval: range(1, 3600), chance: range(0, 100), max: integer(1, STATIC_LIMIT), count: integer(1, 100) });
const entity = z.object({
  speed: range(0, 256), hp: range(1, 10000), activity: range(0, 100), sight: range(0, 1024),
  hours: timeBand, energy: z.boolean(), approach: tags, flee: tags, follow: tags,
  territory: z.boolean(), radius: range(1, MAP_MAX), sizeVariation: range(0, 100),
  speedVariation: range(0, 100), allTerrain: z.boolean(), allowed: tags, terrainSpeed: z.record(id, range(0.1, 5)),
});
export const editable = z.object({
  id, name: text, kind: z.enum(kinds), category: text, tags, visuals,
  size: z.object({ width: range(0.01, MAP_MAX), height: range(0.01, MAP_MAX) }),
  anchor: z.object({ x: range(0, 1), y: range(0, 1) }),
  animations: z.object({ idle: animation, move: animation, rest: animation, sleep: animation }),
  shadow: z.object({ enabled: z.boolean(), width: range(0.01, 300), height: range(0.01, 300), opacity: range(0, 1), x: range(-8192, 8192), y: range(-8192, 8192) }),
  terrain: z.object({ tags, speed: range(0.1, 5) }),
  collision: shape, entity, spawn, despawn: range(1, 31536000).nullable(),
  created: z.number().nonnegative(), updated: z.number().nonnegative(), sample: z.boolean(),
}).refine(value => value.kind !== 'entity' || value.spawn.max <= ENTITY_LIMIT, 'エンティティの発生上限は500')
  .refine(value => states.every(state => {
    const art = value.visuals[state];
    return !art || (art.width === value.visuals.base.width && art.height === value.visuals.base.height);
  }), '状態画像と通常画像の寸法が一致していません');
export const definition = editable.refine(value => value.name.trim().length > 0 && !!value.visuals.base.image, '名前と画像が必要です');
export const layers = ['background', 'terrain', 'normal', 'foreground'] as const;
export const actions = ['Idle', 'Wander', 'Rest', 'Sleep', 'Approach', 'Flee', 'Follow', 'MoveCommand'] as const;
const individual = z.object({
  hp: range(0, 10000), energy: range(0, 100), action: z.enum(actions), moving: z.boolean(), facing: z.union([z.literal(-1), z.literal(1)]),
  center: point, speedFactor: range(0, 2), goal: point.nullable(), command: point.nullable(), target: id.nullable(),
  wait: z.number(), rest: z.boolean(), approachUntil: z.number(),
});
export const placement = point.extend({
  id, definition: id, rotation: range(-180, 180), scale: range(0.05, 20), layer: z.enum(layers),
  z: integer(-100, 100), order: z.number().int(), created: z.number().nonnegative(),
  tile: z.object({ width: range(1, MAP_MAX), height: range(1, MAP_MAX) }).optional(), state: individual.optional(),
});
export const world = z.object({
  id, name: named, width: integer(MAP_MIN, MAP_MAX), height: integer(MAP_MIN, MAP_MAX), ground: color,
  placements: z.array(placement).max(STATIC_LIMIT + ENTITY_LIMIT), elapsed: z.number().nonnegative(),
  minute: range(0, 1440).lt(1440), day: range(60, 86400), fixed: z.boolean(), overlay: z.boolean(),
  timers: z.record(id, z.number().nonnegative()), sample: z.boolean(), updated: z.number().nonnegative(),
}).superRefine((value, ctx) => {
  const ids = new Set<string>();
  let entities = 0;
  for (const placed of value.placements) {
    if (placed.state) entities++;
    if (ids.has(placed.id) || placed.x < 0 || placed.y < 0 || placed.x > value.width || placed.y > value.height)
      ctx.addIssue({ code: 'custom', message: '配置IDまたは座標が不正です' });
    ids.add(placed.id);
  }
  if (entities > ENTITY_LIMIT || ids.size - entities > STATIC_LIMIT)
    ctx.addIssue({ code: 'custom', message: '配置の安全上限を超えています' });
});
export const materialTypes = ['guide', 'part', 'finished'] as const;
export const material = z.object({ id, name: named, kind: z.enum(materialTypes), tags, image: imageId, sample: z.boolean() });
export const tagUses = ['terrain', 'behavior', 'organize'] as const;
export const tag = z.object({ id, name: named, usage: z.enum(tagUses).default('organize') });
export type Tag = z.infer<typeof tag>;
export const settings = z.object({
  theme: z.enum(['light', 'dark']), worldAuto: z.boolean(), worldInterval: integer(10, 600), draftAuto: z.boolean(),
  favorites: z.array(id), recent: z.array(id).max(30), palette: z.array(z.string().regex(/^#[0-9a-f]{8}$/i)).max(48),
  debug: z.boolean(), hitboxes: z.boolean(), paths: z.boolean(),
});
export const catalog = z.object({
  definitions: z.array(definition), worlds: z.array(world), drafts: z.array(editable), materials: z.array(material),
  tags: z.array(tag), settings,
});

export type Point = z.infer<typeof point>;
export type Definition = z.infer<typeof editable>;
export type Kind = Definition['kind'];
export type Art = z.infer<typeof art>;
export type VisualState = typeof states[number];
export type Animation = Definition['animations']['idle'];
export type Placed = z.infer<typeof placement>;
export type World = z.infer<typeof world>;
export type Material = z.infer<typeof material>;
export type Settings = z.infer<typeof settings>;
export type Catalog = z.infer<typeof catalog>;
export type Band = z.infer<typeof timeBand>;

export const defaultSettings: Settings = {
  theme: 'dark', worldAuto: true, worldInterval: 60, draftAuto: true, favorites: [], recent: [],
  palette: ['#141923ff', '#ffffffff', '#df6f67ff', '#efbc58ff', '#81b976ff', '#5c99cfff'],
  debug: false, hitboxes: false, paths: false,
};
export const always: Band = { mode: 'always', start: 360, end: 1080 };
export const blankArt = (width = 64, height = 64): Art => ({ width, height, image: null, layers: [], reference: null });
export function makeDefinition(kind: Kind = 'object', key: string = newId()): Definition {
  const still: Animation = { preset: 'none', period: 0.6, amplitude: 10, strength: 10 };
  return {
    id: key, name: '', kind, category: '', tags: [], visuals: { base: blankArt() }, size: { width: 64, height: 64 },
    anchor: { x: 0.5, y: kind === 'terrain' ? 0.5 : 1 },
    animations: { idle: { ...still }, move: { ...still, preset: 'bounce' }, rest: { ...still }, sleep: { ...still } },
    shadow: { enabled: kind === 'entity', width: 70, height: 20, opacity: 0.25, x: 0, y: 0 },
    terrain: { tags: [GROUND], speed: 1 }, collision: { kind: kind === 'entity' ? 'circle' : 'none', x: 0, y: -4, width: 12, height: 8 },
    entity: { speed: 32, hp: 100, activity: 50, sight: 128, hours: { ...always }, energy: true, approach: [], flee: [],
      follow: [], territory: false, radius: 128, sizeVariation: 0, speedVariation: 0, allTerrain: false, allowed: [GROUND], terrainSpeed: {} },
    spawn: { enabled: false, terrain: [], hours: { ...always }, interval: 10, chance: 20, max: 30, count: 1 },
    despawn: null, created: Date.now(), updated: Date.now(), sample: false,
  };
}
export function makeWorld(name = '新規ワールド', width = 2048, height = 2048, ground = '#67936a'): World {
  return { id: newId(), name, width, height, ground, placements: [], elapsed: 0, minute: 480, day: 600, fixed: false,
    overlay: true, timers: {}, sample: false, updated: Date.now() };
}
export function resetPlacementIds(world: World) {
  const ids = new Map(world.placements.map(p => [p.id, newId()]));
  for (const p of world.placements) {
    p.id = ids.get(p.id)!;
    if (p.state?.target) p.state.target = ids.get(p.state.target) ?? null;
  }
}
export function imageReferences(value: Pick<Catalog, 'definitions' | 'drafts' | 'materials'>) {
  const result = new Set<string>();
  for (const def of [...value.definitions, ...value.drafts]) {
    for (const drawing of Object.values(def.visuals)) {
      if (!drawing) continue;
      if (drawing.image) result.add(drawing.image);
      if (drawing.reference) result.add(drawing.reference.image);
      for (const layer of drawing.layers) result.add(layer.image);
    }
  }
  for (const item of value.materials) result.add(item.image);
  return result;
}
export const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));
export const normAngle = (value: number) => ((value + 180) % 360 + 360) % 360 - 180;
