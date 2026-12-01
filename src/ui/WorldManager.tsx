import { useState } from 'react';
import type { Catalog, World } from '../shared/model.ts';
import { makeWorld, MAP_MAX, MAP_MIN } from '../shared/model.ts';
import { exportUrl } from '../shared/api.ts';
import { NumberField } from './fields.tsx';

export function WorldManager({ catalog, open, create, rename, duplicate, remove, settings, edit }: {
  catalog: Catalog; open: (world: World) => void; create: (world: World) => void; duplicate: (world: World) => void;
  rename: (world: World) => void; remove: (world: World) => void; settings: () => void; edit: () => void;
}) {
  const [name, setName] = useState('');
  const [width, setWidth] = useState(2048), [height, setHeight] = useState(2048);
  const [ground, setGround] = useState('#67936a');
  const worlds = [...catalog.worlds].sort((a, b) => +a.sample - +b.sample || b.updated - a.updated);
  return <main className="manager">
    <header className="toolbar between"><div className="row"><h1>箱庭</h1><span className="separator"/><strong>ワールド管理</strong></div>
      <div className="row"><button onClick={edit}>要素ライブラリ</button><button onClick={settings}>設定</button></div></header>
    <div className="manage-content">
      <form className="manage-section" onSubmit={event => { event.preventDefault(); if (name.trim()) create(makeWorld(name.trim(), width, height, ground)); }}>
        <h2>新規ワールド</h2>
        <div className="row wrap compact">
          <label>ワールド名<input placeholder="ワールド名" value={name} maxLength={120} required onChange={e => setName(e.target.value)}/></label>
          <NumberField label="幅" min={MAP_MIN} max={MAP_MAX} step={1} value={width} change={setWidth}/>
          <NumberField label="高さ" min={MAP_MIN} max={MAP_MAX} step={1} value={height} change={setHeight}/>
          <label>地面色 <input type="color" value={ground} onChange={e => setGround(e.target.value)}/></label>
          <button className="primary" type="submit">作成して開く</button>
        </div>
      </form>
      <section className="manage-section">
        <h2>ワールド</h2>
        <div className="world-list">{worlds.map(world => <article className="between" key={world.id}>
          <div><strong>{world.name}</strong><small>{world.width} × {world.height} {world.sample ? ' · サンプル' : ''}</small></div>
          <div className="row wrap">
            <button onClick={() => open(world)} aria-label={`${world.name}を開く`}>開く</button>
            {!world.sample && <button onClick={() => rename(world)}>名前変更</button>}
            <button onClick={() => duplicate(world)}>複製</button>
            <a className="button" href={exportUrl('world', world.id)}>ZIP</a>
            {!world.sample && <button onClick={() => remove(world)}>削除</button>}
          </div>
        </article>)}</div>
      </section>
    </div>
  </main>;
}
