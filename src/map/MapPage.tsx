import { useEffect, useRef, useState } from 'react';
import { newId, layers } from '../shared/model.ts';
import type { Catalog, Definition, Placed } from '../shared/model.ts';
import { Check, NumberField, clockText, labels } from '../ui/fields.tsx';
import { Library } from '../ui/Library.tsx';
import type { WorldSession } from './session.ts';
import { speeds } from './clock.ts';
import { capacity, bound } from './layout.ts';
import { MapCanvas } from './MapCanvas.tsx';
import type { CanvasTools, Metrics, Mode, PlacementOptions } from './MapCanvas.tsx';
import { Inspector } from './Inspector.tsx';

const modes: Mode[] = ['選択', '配置', '連続配置', '散布'];
type LibraryProps = Omit<Parameters<typeof Library>[0], 'select' | 'selected' | 'catalog'>;
export function MapPage({ session, catalog, save, exit, settings, library, used, report }: {
  session: WorldSession; catalog: Catalog; save: () => void; exit: () => void; settings: () => void; library: LibraryProps;
  used: (def: Definition) => void; report: (message: string) => void;
}) {
  const [left, setLeft] = useState(true), [right, setRight] = useState(true), [ui, setUi] = useState(true);
  const [mode, setMode] = useState<Mode>('選択');
  const [definition, setDefinition] = useState<string>();
  const [command, setCommand] = useState<string | null>(null);
  const [hidden, setHidden] = useState(new Set<string>()), [locked, setLocked] = useState(new Set<string>());
  const [options, setOptions] = useState<PlacementOptions>({ spacing: 24, count: 15, size: false, minScale: .8, maxScale: 1.2, angle: false, minAngle: -45, maxAngle: 45, tile: false });
  const [metric, setMetric] = useState<Metrics>({ fps: 0, frame: 0, count: 0, pending: 0, entities: 0 });
  const [menu, setMenu] = useState<{ x: number; y: number; ids: string[]; current?: string }>();
  const [, render] = useState(0);
  const mapTools = useRef<CanvasTools | null>(null);
  const refresh = () => render(count => count + 1);
  const { world } = session;
  const selectedDef = definition ? session.defs.get(definition) : undefined;
  const updateOptions = (patch: Partial<PlacementOptions>) => setOptions(value => ({ ...value, ...patch }));
  function selected() { return world.placements.filter(p => session.selected.has(p.id) && !locked.has(p.layer) && !hidden.has(p.layer)); }
  function remove(space?: Placed[]) {
    const items = space ?? selected();
    if (!items.length || world.sample) return;
    if (items.length > 1) session.setSpeed(0);
    session.modify({ placements: items.map(p => ({ id: p.id, before: structuredClone(p) })) });
    setMenu(undefined);
    refresh();
  }
  function duplicate(space?: Placed[]) {
    const items = space ?? selected();
    if (!items.length || world.sample) return;
    if (items.length > 1) session.setSpeed(0);
    const entities = items.filter(p => !!p.state).length;
    if (entities > capacity(world, true) || items.length - entities > capacity(world, false)) { report('配置の安全上限に達しました'); return; }
    let order = world.placements.reduce((max, p) => Math.max(p.order, max), 0);
    const clones = items.map(p => {
      const next: Placed = { ...structuredClone(p), ...bound({ x: p.x + 16, y: p.y + 16 }, world), id: newId(), order: ++order };
      if (next.state) { next.state.center = { x: next.x, y: next.y }; next.state.command = null; next.state.goal = null; next.state.target = null; }
      return next;
    });
    session.modify({ placements: clones.map(p => ({ id: p.id, after: p })) });
    session.selected = new Set(clones.map(p => p.id));
    setMenu(undefined); refresh();
  }
  function resize(width: number, height: number) {
    if (width === world.width && height === world.height) return;
    session.setSpeed(0);
    const outside = world.placements.filter(p => p.x > width || p.y > height);
    if (outside.length && !window.confirm(`範囲外の配置 ${outside.length} 件を削除して縮小しますか？`)) { refresh(); return; }
    session.modify({ geometry: { before: { width: world.width, height: world.height }, after: { width, height } },
      placements: outside.map(p => ({ id: p.id, before: structuredClone(p) })) });
    refresh();
  }
  function selectDef(def: Definition) {
    if (world.sample) { report('サンプルを複製すると配置できます'); return; }
    setDefinition(def.id); setMode('配置'); setCommand(null); updateOptions({ tile: false }); used(def);
  }
  function select(id: string) {
    session.selected = new Set([id]); setMode('選択'); setMenu(undefined); refresh();
  }
  function beginCommand(id: string) { setCommand(id); setMenu(undefined); setMode('選択'); }
  function cancel() {
    mapTools.current?.cancel(); setMode('選択'); setCommand(null); setMenu(undefined);
  }
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      const k = event.key.toLowerCase();
      const input = event.target instanceof HTMLElement && (event.target.matches('input,textarea,select,[contenteditable]') || event.target.closest('[role=dialog]'));
      if (document.querySelector('[aria-modal=true]')) return;
      if (event.ctrlKey && k === 's') { event.preventDefault(); if (!input) save(); return; }
      if (input) return;
      if (k === 'escape') cancel();
      if (ui && k === 'delete') { event.preventDefault(); remove(); }
      if (ui && event.ctrlKey && k === 'd') { event.preventDefault(); duplicate(); }
      if (ui && event.ctrlKey && k === 'z') { event.preventDefault(); session.undo(event.shiftKey); refresh(); }
      if (!event.ctrlKey && k === 'p') { session.setSpeed(session.speed ? 0 : session.previousSpeed); refresh(); }
      if (k === 'tab' && (!ui || event.target === document.body)) { event.preventDefault(); if (ui) cancel(); setUi(value => !value); }
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  });
  const menuPlaced = menu?.current && world.placements.find(p => p.id === menu.current);
  const menuDef = menuPlaced ? session.defs.get(menuPlaced.definition) : undefined;
  const zoom = session.camera?.zoom ?? 1;
  return <main className={'workspace' + (!ui ? ' observe' : '')}>
    {ui && <header className="toolbar map-toolbar between">
      <div className="row wrap"><button onClick={exit}>‹ ワールド</button><strong>{world.name}</strong>
        {world.sample ? <small>読み取り専用</small> : <><button className="primary" onClick={save}>保存</button>
          <button disabled={!session.history.undo.length} onClick={() => { session.undo(false); refresh(); }}>Undo</button>
          <button disabled={!session.history.redo.length} onClick={() => { session.undo(true); refresh(); }}>Redo</button></>}
      </div>
      <div className="row wrap time-controls"><span className="mono">{clockText(world.minute)}</span>
        {speeds.map(speed => <button aria-pressed={speed === session.speed} key={speed} onClick={() => { session.setSpeed(speed); refresh(); }}>{speed ? `${speed}×` : '停止'}</button>)}</div>
      <div className="row wrap"><button aria-pressed={left} onClick={() => setLeft(value => !value)}>ライブラリ</button>
        <button aria-pressed={right} onClick={() => setRight(value => !value)}>設定パネル</button>
        <button onClick={() => { cancel(); setUi(false); (document.activeElement as HTMLElement)?.blur(); }}>UI非表示</button><button onClick={settings}>設定</button></div>
    </header>}
    <div className="map-main">
      {ui && left && <aside className="map-left"><Library catalog={catalog} selected={selectedDef?.id ?? null} select={selectDef} {...library}/></aside>}
      <div className="map-center">
        <MapCanvas session={session} selectedDef={selectedDef} mode={mode} options={options} hidden={hidden} locked={locked} settings={catalog.settings} observing={!ui}
          command={command} clearCommand={() => setCommand(null)} refresh={refresh} report={report} metrics={setMetric}
          tools={tools => { mapTools.current = tools; }} contextMenu={(x, y, hits) => setMenu(hits.length ? { x, y, ids: hits.map(p => p.id), current: hits.length === 1 ? hits[0].id : undefined } : undefined)}/>
        {!ui && <button className="restore-ui" onClick={() => setUi(true)} title="Tab">UI表示</button>}
        {command && <button className="map-command" onClick={cancel}>目的地を選択 · Esc</button>}
        {ui && catalog.settings.debug && <div className="debug-panel" aria-label="デバッグ">
          <output data-testid="fps">{metric.fps.toFixed(1)} FPS</output><output data-testid="frame">{metric.frame.toFixed(2)} ms</output>
          <output>静的 {world.placements.length - metric.entities}</output><output>個体 {metric.entities}</output>
          <output>描画 {metric.count}</output><output>経路待ち {metric.pending}</output>
          <output data-testid="elapsed">累積 {world.elapsed.toFixed(2)} 秒</output>
          <output>最終保存 {session.savedAt ? new Date(session.savedAt).toLocaleTimeString('ja-JP') : '—'}</output>
        </div>}
        {menu && ui && <div className="context-menu" role="menu" aria-label="配置メニュー" style={{ left: Math.max(0, Math.min(menu.x, window.innerWidth - 190)), top: Math.max(0, Math.min(menu.y, window.innerHeight - 240)) }}>
          <div className="between"><strong>{menuDef?.name ?? '重なった配置'}</strong><button aria-label="メニューを閉じる" onClick={() => setMenu(undefined)}>×</button></div>
          {!menuPlaced ? menu.ids.slice(0, 50).map(id => {
            const p = world.placements.find(p => p.id === id);
            return p && <button role="menuitem" key={id} onClick={() => { session.selected = new Set([id]); setMenu({ ...menu, current: id }); refresh(); }}>{session.defs.get(p.definition)?.name} · Z{p.z}</button>;
          }) : <>
            <button role="menuitem" onClick={() => { select(menuPlaced.id); setRight(true); }}>個体・配置情報</button>
            {menuPlaced.state && <>
              <button role="menuitem" onClick={() => { session.touches.set(menuPlaced.id, performance.now()); setMenu(undefined); }}>触れる</button>
              <button role="menuitem" disabled={world.sample || !menuDef?.entity.speed} onClick={() => beginCommand(menuPlaced.id)}>移動先指定</button>
              <button role="menuitem" onClick={() => { session.follow = session.follow === menuPlaced.id ? null : menuPlaced.id; setMenu(undefined); }}>{session.follow === menuPlaced.id ? '追従解除' : '追従'}</button>
            </>}
            {!menuDef?.sample && menuDef && <button role="menuitem" onClick={() => library.edit(menuDef)}>定義を編集</button>}
            {!world.sample && <><button role="menuitem" onClick={() => duplicate([menuPlaced])}>複製</button><button role="menuitem" onClick={() => remove([menuPlaced])}>削除</button></>}
          </>}
        </div>}
      </div>
      {ui && right && <aside className="map-right">
        <Inspector session={session} hidden={hidden} locked={locked} select={select} edit={library.edit} duplicate={() => duplicate()} remove={() => remove()}
          command={beginCommand} resize={resize} refresh={refresh}/>
        <details className="display-layers"><summary>描画レイヤー</summary>{layers.map(layer => <div className="row between" key={layer}>
          <span>{labels[layer]}</span><Check label="表示" checked={!hidden.has(layer)} change={value => {
            setHidden(old => { const next = new Set(old); if (value) next.delete(layer); else next.add(layer); return next; });
          }}/><Check label="ロック" checked={locked.has(layer)} change={value => {
            setLocked(old => { const next = new Set(old); if (value) next.add(layer); else next.delete(layer); return next; });
          }}/>
        </div>)}</details>
      </aside>}
    </div>
    {ui && <footer className="toolbar map-footer between">
      <div className="row wrap">{modes.map(item => <button key={item} disabled={item !== '選択' && (!selectedDef || world.sample)} aria-pressed={mode === item}
        onClick={() => { setCommand(null); setMode(item); if (item === '散布') updateOptions({ tile: false }); }}>{item}</button>)}
        {selectedDef?.kind === 'terrain' && mode === '配置' && <Check label="テクスチャ領域" checked={options.tile} change={tile => updateOptions({ tile })}/>}
        {mode === '連続配置' && <NumberField label="間隔" min={1} max={4096} value={options.spacing} change={spacing => updateOptions({ spacing })}/>}
        {mode === '散布' && <details className="scatter-options"><summary>散布設定</summary>
          <NumberField label="個数" min={1} max={5000} step={1} value={options.count} change={count => updateOptions({ count })}/>
          {(['size', 'angle'] as const).map((kind, i) => <div key={kind}><Check label={i ? '角度をランダム化' : 'サイズをランダム化'} checked={options[kind]} change={value => updateOptions({ [kind]: value })}/>
            {options[kind] && (i ? ['minAngle', 'maxAngle'] as const : ['minScale', 'maxScale'] as const).map((key, j) => <NumberField key={key}
              label={(j ? '最大' : '最小') + (i ? '角度' : '倍率')} min={i ? -180 : .05} max={i ? 180 : 20} value={options[key]} change={value => updateOptions({ [key]: value })}/>)}</div>)}
        </details>}
      </div>
      <output className="save-status">{session.saveError || (session.dirty ? '未保存' : session.savedAt ? `保存済み ${new Date(session.savedAt).toLocaleTimeString('ja-JP')}` : '')}</output>
      <div className="row"><button aria-label="縮小" onClick={() => mapTools.current?.zoom(.8)}>−</button><output>{(zoom * 100).toFixed(0)}%</output>
        <button aria-label="拡大" onClick={() => mapTools.current?.zoom(1.25)}>＋</button><button onClick={() => mapTools.current?.fit()}>全体</button></div>
    </footer>}
  </main>;
}
