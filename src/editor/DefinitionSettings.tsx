import { useState } from 'react';
import { Check, Hours, NumberField, Select, TagPicker } from '../ui/fields.tsx';
import { makeDefinition, kinds, presets } from '../shared/model.ts';
import type { Catalog, Definition, VisualState } from '../shared/model.ts';

type Props = { def: Definition; change: (definition: Definition) => void; tags: Catalog['tags'] };
export function BasicSettings({ def, change, tags, referenced }: Props & { referenced: boolean }) {
  const e = def.entity, spawn = def.spawn;
  const [sizeLock, setSizeLock] = useState(true);
  const update = (patch: Partial<Definition>) => change({ ...def, ...patch });
  const entity = (patch: Partial<Definition['entity']>) => update({ entity: { ...e, ...patch } });
  function resize(key: 'width' | 'height', value: number) {
    const other = key === 'width' ? 'height' : 'width';
    const proportion = def.size[other] / def.size[key];
    const limit = sizeLock ? Math.max(.01 / proportion, Math.min(8192 / proportion, value)) : value;
    update({ size: { ...def.size, [key]: limit, ...(sizeLock ? { [other]: limit * proportion } : {}) } });
  }
  return <div className="settings-fields">
    <label>名前<input maxLength={120} value={def.name} onChange={event => update({ name: event.target.value })}/></label>
    <label>カテゴリ<input maxLength={120} value={def.category} onChange={event => update({ category: event.target.value })}/></label>
    {referenced ? <label>種類 <output>{def.kind === 'terrain' ? '地形' : def.kind === 'entity' ? 'エンティティ' : 'オブジェクト'}</output></label> :
      <Select label="種類" value={def.kind} options={kinds} change={kind => {
        if (kind === def.kind) return;
        const defaults = makeDefinition(kind, def.id);
        update({ kind, anchor: defaults.anchor, collision: defaults.collision, shadow: defaults.shadow,
          spawn: kind === 'entity' ? { ...def.spawn, max: Math.min(def.spawn.max, 500) } : def.spawn });
      }}/>}
    <TagPicker label="タグ" tags={tags} values={def.tags} change={values => update({ tags: values })}/>
    <div className="row wrap">
      <NumberField label="表示幅" min={.01} max={8192} value={def.size.width} change={width => resize('width', width)}/>
      <NumberField label="表示高" min={.01} max={8192} value={def.size.height} change={height => resize('height', height)}/>
      <Check label="縦横比を固定" checked={sizeLock} change={setSizeLock}/>
    </div>
    {def.kind === 'terrain' && <>
      <TagPicker label="地形タグ" tags={tags} values={def.terrain.tags} change={values => update({ terrain: { ...def.terrain, tags: values } })}/>
      <NumberField label="地形速度倍率" min={.1} max={5} value={def.terrain.speed} change={speed => update({ terrain: { ...def.terrain, speed } })}/>
    </>}
    {def.kind === 'entity' && <>
      <div className="row wrap">
        <NumberField label="速度 単位/秒" min={0} max={256} value={e.speed} change={speed => entity({ speed })}/>
        <NumberField label="最大体力" min={1} max={10000} value={e.hp} change={hp => entity({ hp })}/>
        <NumberField label="活動性" min={0} max={100} value={e.activity} change={activity => entity({ activity })}/>
        <NumberField label="視認範囲" min={0} max={1024} value={e.sight} change={sight => entity({ sight })}/>
      </div>
      <details><summary>行動条件</summary>
        <Hours label="活動時間" value={e.hours} change={hours => entity({ hours })}/>
        <Check label="エネルギー消費" checked={e.energy} change={energy => entity({ energy })}/>
        {(['approach', 'flee', 'follow'] as const).map((key, i) =>
          <TagPicker key={key} label={['接近対象', '逃走対象', '追従対象'][i]} tags={tags} values={e[key]} change={values => entity({ [key]: values })}/>)}
        <Check label="縄張り" checked={e.territory} change={territory => entity({ territory })}/>
        {e.territory && <NumberField label="縄張り半径" min={1} max={8192} value={e.radius} change={radius => entity({ radius })}/>}
        <NumberField label="サイズ個体差 ±%" min={0} max={100} value={e.sizeVariation} change={sizeVariation => entity({ sizeVariation })}/>
        <NumberField label="速度個体差 ±%" min={0} max={100} value={e.speedVariation} change={speedVariation => entity({ speedVariation })}/>
      </details>
      <details><summary>通行条件</summary>
        <Check label="全地形を許可" checked={e.allTerrain} change={allTerrain => entity({ allTerrain })}/>
        {!e.allTerrain && <TagPicker label="通行可能タグ" tags={tags} values={e.allowed} change={allowed => entity({ allowed })}/>}
        {tags.map(tag => <NumberField key={tag.id} label={`${tag.name}の速度補正`} min={.1} max={5} value={e.terrainSpeed[tag.id] ?? 1}
          change={value => {
            const terrainSpeed = { ...e.terrainSpeed };
            if (value === 1) delete terrainSpeed[tag.id]; else terrainSpeed[tag.id] = value;
            entity({ terrainSpeed });
          }}/>)}
      </details>
    </>}
    {def.kind !== 'terrain' && <details><summary>自然発生・デスポーン</summary>
      <Check label="自然発生" checked={spawn.enabled} change={enabled => update({ spawn: { ...spawn, enabled } })}/>
      {spawn.enabled && <>
        <TagPicker label="発生可能地形" tags={tags} values={spawn.terrain} change={terrain => update({ spawn: { ...spawn, terrain } })}/>
        <Hours label="発生時間" value={spawn.hours} change={hours => update({ spawn: { ...spawn, hours } })}/>
        {(['interval', 'chance', 'max', 'count'] as const).map((key, i) => <NumberField key={key}
          label={['抽選間隔 秒', '確率 %', '最大個体数', '1回の個体数'][i]} min={[1, 0, 1, 1][i]}
          max={[3600, 100, def.kind === 'entity' ? 500 : 5000, 100][i]} step={i >= 2 ? 1 : 'any'} value={spawn[key]}
          change={value => update({ spawn: { ...spawn, [key]: value } })}/>)}
      </>}
      <Check label="時間指定デスポーン" checked={def.despawn !== null} change={enabled => update({ despawn: enabled ? 60 : null })}/>
      {def.despawn !== null && <NumberField label="生成後 秒" value={def.despawn} min={1} max={31536000} change={despawn => update({ despawn })}/>}
    </details>}
  </div>;
}
export function HitSettings({ def, change }: Omit<Props, 'tags'>) {
  const shape = def.collision;
  return <div className="settings-fields">
    <NumberField label="アンカー X %" min={0} max={100} value={def.anchor.x * 100} change={x => change({ ...def, anchor: { ...def.anchor, x: x / 100 } })}/>
    <NumberField label="アンカー Y %" min={0} max={100} value={def.anchor.y * 100} change={y => change({ ...def, anchor: { ...def.anchor, y: y / 100 } })}/>
    {def.kind === 'terrain' ? <output>地形マスク · アルファ値128以上</output> : <>
      <Select label="衝突形状" value={shape.kind} options={['none', 'circle', 'rect']} change={kind => change({ ...def, collision: { ...shape, kind } })}/>
      {shape.kind !== 'none' && (['x', 'y', 'width', 'height'] as const).filter(key => key !== 'height' || shape.kind === 'rect').map((key, i) =>
        <NumberField key={key} label={['判定X', '判定Y', shape.kind === 'circle' ? '判定直径' : '判定幅', '判定高'][i]}
          value={shape[key]} min={i < 2 ? -8192 : .01} max={8192} change={value => change({ ...def, collision: { ...shape, [key]: value } })}/>)}
    </>}
  </div>;
}
export function AnimationSettings({ def, change, state }: Omit<Props, 'tags'> & { state: VisualState }) {
  const key = def.kind === 'entity' ? state : 'idle';
  const animation = def.animations[key];
  const set = (patch: Partial<typeof animation>) => change({ ...def, animations: { ...def.animations, [key]: { ...animation, ...patch } } });
  const shadow = (patch: Partial<Definition['shadow']>) => change({ ...def, shadow: { ...def.shadow, ...patch } });
  return <div className="settings-fields">
    <Select label="プリセット" value={animation.preset} options={presets} change={preset => set({ preset })}/>
    {animation.preset !== 'none' && <NumberField label="周期 秒" min={.1} max={10} value={animation.period} change={period => set({ period })}/>}
    {['bounce', 'walk', 'float'].includes(animation.preset) && <NumberField label="振幅 %" min={0} max={100} value={animation.amplitude} change={amplitude => set({ amplitude })}/>}
    {animation.preset !== 'none' && animation.preset !== 'float' && <NumberField label="変形強度 %" min={0} max={100} value={animation.strength} change={strength => set({ strength })}/>}
    {def.kind !== 'terrain' && <details open><summary>影</summary>
      <Check label="影を表示" checked={def.shadow.enabled} change={enabled => shadow({ enabled })}/>
      {def.shadow.enabled && (['width', 'height', 'opacity', 'x', 'y'] as const).map((field, i) =>
        <NumberField key={field} label={['影の幅 %', '影の高 %', '影の不透明度', '影のX', '影のY'][i]}
          min={[.01, .01, 0, -8192, -8192][i]} max={[300, 300, 1, 8192, 8192][i]} value={def.shadow[field]} change={value => shadow({ [field]: value })}/>)}
    </details>}
  </div>;
}
