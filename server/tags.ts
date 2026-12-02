import { GROUND, newId } from '../src/shared/model.ts';
import type { Catalog, Definition, Tag } from '../src/shared/model.ts';

const initial: Tag[] = [];
function defaults(usage: Tag['usage'], names: string[]) {
  for (const [index, name] of names.entries()) {
    const id = name === '基本地面' ? GROUND : name === '水域' ? 'sample-water-tag' :
      name === '小動物' ? 'sample-animal-tag' : `tag-${usage}-${index + 1}`;
    initial.push({ id, name, usage });
  }
}
defaults('terrain', '基本地面、陸地、草地、森林、砂地、砂漠、岩場、山地、雪原、氷上、水域、浅瀬、深水、河川、湖、海、湿地、道、屋内'.split('、'));
defaults('behavior', '動物、小動物、大型動物、鳥類、魚類、昆虫、爬虫類、両生類、人、NPC、モンスター、植物、樹木、草花、キノコ、機械、精霊、草食、肉食、雑食、捕食者、被捕食者、友好、中立、敵対、水生、陸生、飛行'.split('、'));
defaults('organize', '建造物、岩、装飾、家具'.split('、'));

export const tagNameKey = (name: string) => name.normalize('NFKC').trim().toLocaleLowerCase('ja');
const terrainTags = (def: Definition) => [...def.terrain.tags, ...def.entity.allowed, ...Object.keys(def.entity.terrainSpeed), ...def.spawn.terrain];
const behaviorTags = (def: Definition) => [...def.entity.approach, ...def.entity.flee, ...def.entity.follow];
export const definitionTagIds = (def: Definition) => [...def.tags, ...terrainTags(def), ...behaviorTags(def)];

export function legacyTagUsage(tags: (Omit<Tag, 'usage'> & Partial<Pick<Tag, 'usage'>>)[], defs: Definition[]): Tag[] {
  const terrain = new Set(defs.flatMap(terrainTags));
  const behavior = new Set(defs.flatMap(behaviorTags));
  return tags.map(tag => ({
    ...tag,
    usage: tag.id === GROUND ? 'terrain' : tag.usage ?? initial.find(item => item.id === tag.id || tagNameKey(item.name) === tagNameKey(tag.name))?.usage ??
      (terrain.has(tag.id) ? 'terrain' : behavior.has(tag.id) ? 'behavior' : 'organize'),
  }));
}

export function addInitialTags(tags: Tag[]) {
  const names = new Set(tags.map(item => tagNameKey(item.name)));
  const ids = new Set(tags.map(item => item.id));
  for (const item of initial) {
    if (item.id === GROUND ? ids.has(GROUND) : names.has(tagNameKey(item.name))) continue;
    const id = ids.has(item.id) ? newId() : item.id;
    tags.push({ ...item, id });
    names.add(tagNameKey(item.name));
    ids.add(id);
  }
}

export function tagReferences(data: Catalog, id: string) {
  return [
    ...data.definitions.filter(def => definitionTagIds(def).includes(id)).map(def => `${def.name}${def.sample ? '（サンプル）' : ''}`),
    ...data.drafts.filter(def => definitionTagIds(def).includes(id)).map(def => `${def.name || '無題'}（下書き）`),
    ...data.materials.filter(item => item.tags.includes(id)).map(item => `${item.name}（画像素材）`),
  ];
}
