import type { Definition, Placed } from '../shared/model.ts';
import { layers, MAP_MAX, MAP_MIN } from '../shared/model.ts';
import { Check, NumberField, Select, clockText, clockValue, labels } from '../ui/fields.tsx';
import { makePlacement } from './layout.ts';
import type { WorldSession } from './session.ts';

export function Inspector({ session, hidden, locked, select, edit, duplicate, remove, command, resize, refresh }: {
  session: WorldSession; hidden: Set<string>; locked: Set<string>; select: (id: string) => void;
  edit: (def: Definition) => void; duplicate: () => void; remove: () => void; command: (id: string) => void;
  resize: (width: number, height: number) => void; refresh: () => void;
}) {
  const { world } = session;
  const selected = world.placements.filter(p => session.selected.has(p.id));
  const p = selected.length === 1 ? selected[0] : undefined;
  const def = p && session.defs.get(p.definition);
  const readonly = world.sample || !!(p && (locked.has(p.layer) || hidden.has(p.layer)));
  const change = (patch: Partial<Placed>) => { if (p && !readonly) { session.update(p, patch); refresh(); } };
  const updateWorld = (patch: Partial<typeof world>) => { Object.assign(world, patch); session.mark(); refresh(); };
  return <div className="inspector">
    <h2>インスペクター</h2>
    {p && def ? <>
      <strong>{def.name}</strong><small>{labels[def.kind]} · {labels[p.layer]}</small>
      {!readonly && <div className="compact inspector-grid">
        <NumberField label="X" min={0} max={world.width} value={p.x} change={x => change({ x })}/>
        <NumberField label="Y" min={0} max={world.height} value={p.y} change={y => change({ y })}/>
        <NumberField label="角度 °" min={-180} max={180} value={p.rotation} change={rotation => change({ rotation })}/>
        <NumberField label="倍率" min={.05} max={20} value={p.scale} change={scale => change({ scale })}/>
        <Select label="描画レイヤー" value={p.layer} options={layers} change={layer => change({ layer })}/>
        <NumberField label="Z-index" min={-100} max={100} step={1} value={p.z} change={z => change({ z })}/>
        <NumberField label="配置順" min={-1000000} max={1000000} step={1} value={p.order} change={order => change({ order })}/>
        {p.tile && <>
          <NumberField label="領域幅" min={1} max={MAP_MAX} value={p.tile.width} change={width => { session.setSpeed(0); change({ tile: { ...p.tile!, width } }); }}/>
          <NumberField label="領域高" min={1} max={MAP_MAX} value={p.tile.height} change={height => { session.setSpeed(0); change({ tile: { ...p.tile!, height } }); }}/>
        </>}
      </div>}
      {p.state && <>
        <dl className="state"><dt>行動</dt><dd>{labels[p.state.action]}</dd><dt>体力</dt><dd>{p.state.hp.toFixed(0)} / {def.entity.hp}</dd>
          <dt>エネルギー</dt><dd>{p.state.energy.toFixed(0)} / 100</dd><dt>経過</dt><dd>{(world.elapsed - p.created).toFixed(1)} 秒</dd></dl>
        <div className="row wrap">
          <button onClick={() => { session.touches.set(p.id, performance.now()); refresh(); }}>触れる</button>
          <button disabled={readonly || !def.entity.speed || !p.state.speedFactor} onClick={() => command(p.id)}>移動先指定</button>
          <button aria-pressed={session.follow === p.id} onClick={() => { session.follow = session.follow === p.id ? null : p.id; refresh(); }}>追従</button>
        </div>
      </>}
      <div className="row wrap">
        {!def.sample && <button onClick={() => edit(def)}>定義を編集</button>}
        {!readonly && <><button onClick={duplicate}>複製</button><button onClick={remove}>削除</button></>}
      </div>
      {!readonly && <label>定義差し替え<select value={def.id} onChange={event => {
        const next = session.defs.get(event.target.value);
        if (!next || next.id === def.id) return;
        const fresh = makePlacement(next, p, world.elapsed, p.order, Math.random, p.scale);
        session.update(p, { definition: next.id, created: world.elapsed, state: fresh.state }, true);
        refresh();
      }}>
        {[...session.defs.values()].filter(item => item.kind === def.kind).map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
      </select></label>}
    </> : selected.length ? <>
      <output>{selected.length} 件を選択</output>
      {!world.sample && <div className="row wrap"><button onClick={duplicate}>一括複製</button><button onClick={remove}>一括削除</button></div>}
      {selected.slice(0, 30).map(p => <button key={p.id} onClick={() => select(p.id)}>{session.defs.get(p.definition)?.name}</button>)}
    </> : <output>選択なし</output>}
    <details><summary>ワールド設定</summary>
      {world.sample ? <output>{world.width} × {world.height} · 読み取り専用</output> : <>
        <div className="row wrap compact"><NumberField label="マップ幅" min={MAP_MIN} max={MAP_MAX} step={1} value={world.width} change={width => resize(width, world.height)}/>
          <NumberField label="マップ高さ" min={MAP_MIN} max={MAP_MAX} step={1} value={world.height} change={height => resize(world.width, height)}/></div>
        <label>基本地面<input type="color" value={world.ground} onChange={event => updateWorld({ ground: event.target.value })}/></label>
        <NumberField label="1日 秒" min={60} max={86400} value={world.day} change={day => updateWorld({ day })}/>
        <label>時刻<input type="time" value={clockText(world.minute)} onChange={event => { if (event.target.value) updateWorld({ minute: clockValue(event.target.value) }); }}/></label>
        <Check label="時刻固定" checked={world.fixed} change={fixed => updateWorld({ fixed })}/>
        <Check label="昼夜の色調" checked={world.overlay} change={overlay => updateWorld({ overlay })}/>
      </>}
    </details>
  </div>;
}
