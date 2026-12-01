import { PNG } from 'pngjs';
import { GROUND, makeDefinition, makeWorld } from '../src/shared/model.ts';
import type { Definition, Kind, Material, World } from '../src/shared/model.ts';
import { makePlacement } from '../src/map/layout.ts';
import type { Store } from './store.ts';

const width = 64, height = 64;
function art(paint: (brush: ReturnType<typeof tools>) => void) {
  const png = new PNG({ width, height });
  paint(tools(png));
  return PNG.sync.write(png);
}
function tools(png: PNG) {
  function dot(x: number, y: number, color: number) {
    if (x < 0 || y < 0 || x >= width || y >= height) return;
    const i = (y * width + x) * 4;
    png.data.writeUInt32BE(color, i);
  }
  const rect = (x: number, y: number, w: number, h: number, color: number) => {
    for (let row = y; row < y + h; row++) for (let col = x; col < x + w; col++) dot(col, row, color);
  };
  const ellipse = (x: number, y: number, rx: number, ry: number, color: number, line = false) => {
    for (let row = Math.floor(y - ry); row <= y + ry; row++) for (let col = Math.floor(x - rx); col <= x + rx; col++) {
      const dist = ((col - x) / rx) ** 2 + ((row - y) / ry) ** 2;
      if (dist <= 1 && (!line || dist >= .72)) dot(col, row, color);
    }
  };
  return { dot, rect, ellipse };
}
type Paint = Parameters<typeof art>[0];
const terrain = (main: number, edge: number, specks: number): Paint => ({ rect, ellipse }) => {
  ellipse(32, 33, 31, 28, edge); ellipse(32, 30, 29, 25, main);
  for (let i = 0; i < 9; i++) rect(12 + i * 23 % 38, 14 + i * 13 % 32, 2 + i % 3, 1, specks);
};
const tree: Paint = ({ rect, ellipse }) => {
  rect(26, 36, 10, 24, 0x765343ff); rect(28, 43, 5, 17, 0xa67754ff);
  ellipse(31, 25, 22, 22, 0x335d52ff); ellipse(29, 21, 19, 17, 0x56946dff);
  ellipse(19, 17, 7, 5, 0x80ae76ff); ellipse(40, 24, 9, 7, 0x6ea97aff);
};
const rock: Paint = ({ rect, ellipse }) => {
  ellipse(32, 44, 25, 16, 0x506272ff); ellipse(35, 39, 19, 11, 0x92a1adff);
  rect(22, 39, 18, 6, 0xaab5bfff); rect(16, 47, 15, 4, 0x667888ff);
};
const house: Paint = ({ dot, rect }) => {
  rect(14, 30, 37, 28, 0xd6bb92ff); rect(15, 29, 34, 3, 0xe5cca4ff);
  for (let y = 12; y < 32; y++) for (let x = 32 - (y - 11); x <= 32 + y - 11; x++) dot(x, y, y > 28 ? 0x71494fff : 0xb06a65ff);
  rect(34, 43, 10, 16, 0x776154ff); rect(20, 38, 9, 9, 0x536e80ff); rect(22, 40, 5, 5, 0xb5d3d5ff);
};
const animal = (main: number, trim: number, form: number, asleep = false): Paint => ({ rect, ellipse }) => {
  if (form === 1) {
    ellipse(32, 36, 20, 13, trim); ellipse(35, 35, 17, 10, main);
    for (let i = 0; i < 5; i++) rect(8 + i, 29 + i, 5, 14 - i * 2, main);
    ellipse(43, 33, 2, asleep ? 1 : 2, 0x202a38ff);
    return;
  }
  ellipse(28, 43, 18, 12, trim); ellipse(31, 41, 17, 11, main); ellipse(43, 34, 12, 12, main);
  if (form === 0) { ellipse(39, 23, 4, 10, trim); ellipse(45, 20, 4, 11, main); }
  else { ellipse(43, 44, 10, 7, 0xdfa15aff); ellipse(50, 37, 7, 3, 0xefb860ff); }
  ellipse(47, 32, 2, asleep ? 1 : 2, 0x202a38ff);
  rect(22, 51, 8, 5, trim); rect(35, 51, 8, 5, trim);
};

export function seedSamples(store: Store) {
  const original = store.snapshot();
  if (original.worlds.some(world => world.id === 'sample-world')) return;
  const water = 'sample-water-tag', animalTag = 'sample-animal-tag';
  const defs: Definition[] = [];
  function add(id: string, kind: Kind, name: string, category: string, paint: Paint, display: number) {
    const def = makeDefinition(kind, `sample-${id}`);
    Object.assign(def, { name, category, sample: true, size: { width: display, height: display } });
    def.visuals.base.image = store.addImage(art(paint));
    defs.push(def);
    return def;
  }
  const grass = add('grass', 'terrain', '草地', '地面', terrain(0x8ca86fff, 0x77965bff, 0xa3b880ff), 245);
  const sand = add('sand', 'terrain', '砂地', '地面', terrain(0xd9c18dff, 0xbda270ff, 0xf0d49aff), 130);
  sand.terrain.speed = .8;
  const pond = add('pond', 'terrain', '水場', '水辺', terrain(0x608fafff, 0xa0bcc4ff, 0x86b7caff), 182);
  pond.terrain = { tags: [water], speed: .7 };
  const oak = add('tree', 'object', '木', '植物', tree, 72);
  oak.animations.idle.preset = 'sway'; oak.animations.idle.period = 3;
  oak.collision = { kind: 'circle', x: 0, y: -5, width: 13, height: 13 };
  const stone = add('rock', 'object', '岩', '自然物', rock, 47);
  stone.collision = { kind: 'rect', x: 0, y: -10, width: 30, height: 12 };
  const cabin = add('house', 'object', '小屋', '建造物', house, 75);
  cabin.collision = { kind: 'rect', x: 0, y: -10, width: 43, height: 21 };
  const rabbit = add('rabbit', 'entity', 'ウサギ', '動物', animal(0xf0dfcaff, 0xd19e9bff, 0), 48);
  rabbit.tags = [animalTag];
  rabbit.visuals.sleep = { ...rabbit.visuals.base, image: store.addImage(art(animal(0xe8dac6ff, 0xd19e9bff, 0, true))) };
  const fish = add('fish', 'entity', '魚', '動物', animal(0xf3ae62ff, 0xba754fff, 1), 40);
  fish.entity.allowed = [water]; fish.entity.speed = 25;
  fish.animations.move.preset = 'walk'; fish.animations.move.amplitude = 2;
  const duck = add('duck', 'entity', 'アヒル', '動物', animal(0xeeddacff, 0xcbbc87ff, 2), 49);
  duck.entity.allowed = [GROUND, water]; duck.entity.follow = [animalTag];
  const world: World = { ...makeWorld('サンプルワールド', 896, 672, '#779667'), id: 'sample-world', sample: true };
  function place(def: Definition, x: number, y: number, scale = 1, rotation = 0) {
    const next = makePlacement(def, { x, y }, 0, world.placements.length + 1, Math.random, scale);
    next.id = `sample-place-${world.placements.length}`; next.rotation = rotation;
    world.placements.push(next);
  }
  place(grass, 430, 319, 2.4, -10); place(sand, 306, 300, 1.3, 6); place(pond, 581, 345, 1.5, 8);
  place(cabin, 346, 283, 1.1); place(stone, 480, 400); place(stone, 425, 248, .7);
  for (const [x, y, scale] of [[230, 301, 1.1], [260, 370, .9], [370, 211, 1], [701, 365, 1.3], [675, 260, .9], [456, 495, 1.1], [626, 515, .9]])
    place(oak, x, y, scale);
  place(rabbit, 355, 354); place(rabbit, 425, 386, .88); place(duck, 502, 339); place(fish, 573, 337); place(fish, 621, 367, .84);
  const materials: Material[] = [
    ...['正面アタリ', '横顔アタリ', '全身アタリ'].map((name, index): Material => ({
      id: `sample-guide-${index}`, name, kind: 'guide', tags: [], sample: true, image: store.addImage(art(({ ellipse, rect }) => {
        ellipse(32, 24, 15 + index * 2, 17, 0x57779bff, true);
        ellipse(32, 46, 22 - index * 3, 13, 0x57779bff, true);
        rect(31, 8, 1, 44, 0x7896b2aa); rect(12, 24, 39, 1, 0x7896b2aa);
      })),
    })),
    ...['目', '口', 'ほお'].map((name, index): Material => ({
      id: `sample-part-${index}`, name, kind: 'part', tags: [], sample: true, image: store.addImage(art(({ ellipse }) => {
        ellipse(24 + index * 4, 28 + index * 4, 3 + index, 5 - index, index === 2 ? 0xdc918cff : 0x28374bff);
        if (index !== 1) ellipse(40, 28 + index * 4, 3 + index, 5 - index, index === 2 ? 0xdc918cff : 0x28374bff);
      })),
    })),
  ];
  store.update(data => {
    for (const [id, name] of [[water, '水域'], [animalTag, '小動物']]) if (!data.tags.some(tag => tag.id === id)) data.tags.push({ id, name });
    data.definitions.push(...defs.filter(def => !data.definitions.some(item => item.id === def.id)));
    data.materials.push(...materials.filter(material => !data.materials.some(item => item.id === material.id)));
    data.worlds.push(world);
  });
}
