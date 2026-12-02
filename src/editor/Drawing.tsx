import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { PointerEvent, ReactNode } from 'react';
import { clamp, newId } from '../shared/model.ts';
import type { Point, Settings } from '../shared/model.ts';
import { FileButton, Check, NumberField, Select } from '../ui/fields.tsx';
import { message } from '../shared/api.ts';
import { paintDocument, pngBlob, readImage, newLayer } from './document.ts';
import type { Document } from './document.ts';
import { bounds, copy, fillMask, flood, hex, line, maskFor, pixelPatch, plot, resize, rgba, shape, transform } from './pixels.ts';
import { useImageView } from './viewport.ts';
import type { Raster } from './pixels.ts';

export const imageAccept = 'image/png,image/jpeg,image/webp';
const tools = ['ペン', '消しゴム', 'バケツ', 'バケツ消去', 'スポイト', '直線', '矩形', '楕円', '矩形選択', '投げ縄選択', '投げ縄塗り', '投げ縄消し'] as const;
type Tool = typeof tools[number];
export type DrawingEdit = { bytes: number; apply: (doc: Document, redo: boolean) => Document };
type Stroke = { pointer: number; start: Point; last: Point; points: Point[]; pixels?: Raster; original?: Raster };

export function downloadPng(element: HTMLCanvasElement, name: string) {
  return pngBlob(element).then(blob => {
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url; link.download = name; link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  });
}

export function Drawing({ doc, change, resizeDoc, settings, updateSettings, report, active, history, controls, panelOpen, setPanelOpen }: {
  doc: Document; change: (doc: Document, edit: DrawingEdit) => void; resizeDoc: (width: number, height: number, scale: boolean) => void;
  settings: Settings; updateSettings: (settings: Settings) => void; report: (message: string) => void; active: boolean;
  history: { undo: boolean; redo: boolean; step: (forward: boolean) => void };
  controls: ReactNode; panelOpen: boolean; setPanelOpen: (open: boolean) => void;
}) {
  const [selected, setSelected] = useState(doc.layers[0]?.id);
  const [tool, setTool] = useState<Tool>('ペン');
  const [color, setColor] = useState('#141923ff');
  const [brush, setBrush] = useState(1);
  const [opacity, setOpacity] = useState(100);
  const [tolerance, setTolerance] = useState(0);
  const [filled, setFilled] = useState(false);
  const [mirrorX, setMirrorX] = useState(false);
  const [mirrorY, setMirrorY] = useState(false);
  const [grid, setGrid] = useState(false);
  const { area, view: cameraView, setView, fit, magnify } = useImageView(doc.width, doc.height, active);
  const [mask, setMask] = useState<Uint8Array>();
  const [size, setSize] = useState({ width: doc.width, height: doc.height });
  const [transformFields, setTransform] = useState({ x: 0, y: 0, rotation: 0, scale: 1 });
  const [, redraw] = useState(0);
  const view = useRef<HTMLCanvasElement>(null);
  const maskView = useRef<HTMLCanvasElement>(null);
  const maskOverlay = useRef<ImageData | null>(null);
  const drag = useRef<Stroke | null>(null);
  const camera = useRef<{ x: number; y: number; pointer: number } | null>(null);
  const space = useRef(false);
  const clipboard = useRef<{ image: Raster; mask: Uint8Array } | null>(null);
  const index = Math.max(0, doc.layers.findIndex(layer => layer.id === selected));
  const layer = doc.layers[index];
  const lasso = tool.startsWith('投げ縄');
  const picking = tool === '矩形選択' || tool === '投げ縄選択';
  const directLasso = lasso && !picking;
  const polygon = picking || lasso;
  const writable = !!layer && !layer.locked && layer.visible;
  const paint = rgba(color);
  paint[3] = Math.round(paint[3] * opacity / 100);
  const currentMask = mask?.length === doc.width * doc.height ? mask : undefined;
  useEffect(() => { setSize({ width: doc.width, height: doc.height }); setMask(undefined); }, [doc.width, doc.height]);

  function show(work = doc) {
    if (!view.current) return;
    paintDocument(work, view.current, true);
  }
  function showMask(selection = currentMask, outline?: Point[], clip?: Uint8Array) {
    const canvas = maskView.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d')!;
    ctx.clearRect(0, 0, doc.width, doc.height);
    if (!selection && !outline) return;
    let overlay = maskOverlay.current;
    if (!overlay || overlay.width !== doc.width || overlay.height !== doc.height) {
      overlay = ctx.createImageData(doc.width, doc.height);
      maskOverlay.current = overlay;
    }
    const colors = overlay.data;
    colors.fill(0);
    for (let i = 0; selection && i < selection.length; i++) if (selection[i] && (!clip || clip[i])) {
      const edge = !selection[i - doc.width] || !selection[i + doc.width] || i % doc.width === 0 ||
        i % doc.width === doc.width - 1 || !selection[i - 1] || !selection[i + 1];
      const offset = i * 4;
      colors[offset] = 113;
      colors[offset + 1] = 190;
      colors[offset + 2] = 255;
      colors[offset + 3] = edge ? 215 : 54;
    }
    ctx.putImageData(overlay, 0, 0);
    if (outline?.length && outline.length > 1) {
      ctx.beginPath();
      ctx.moveTo(outline[0].x, outline[0].y);
      for (const point of outline.slice(1)) ctx.lineTo(point.x, point.y);
      ctx.closePath();
      ctx.lineWidth = Math.max(.25, 1.5 / cameraView.zoom);
      ctx.strokeStyle = '#9fd6ff';
      ctx.stroke();
    }
  }
  useLayoutEffect(() => { if (active && !drag.current) { show(); showMask(); } });

  function update(next: Document) {
    const images = new Set(doc.layers.map(layer => layer.pixels));
    const oldImages = new Set(next.layers.map(layer => layer.pixels));
    const bytes = [...doc.layers, ...next.layers].reduce((sum, layer, i) => sum +
      ((i < doc.layers.length ? !oldImages.has(layer.pixels) : !images.has(layer.pixels)) ? layer.pixels.data.byteLength : 0), 0);
    change(next, { bytes, apply: (_source, forward) => forward ? next : doc });
  }
  function updateLayer(patch: Partial<typeof layer>, position = index) {
    update({ ...doc, layers: doc.layers.map((value, index) => index === position ? { ...value, ...patch } : value) });
  }
  function pixels(next: Raster) {
    if (!layer || layer.locked) return;
    const diff = pixelPatch(layer.pixels, next);
    if (!diff) return;
    const key = layer.id;
    const replace = (source: Document, image: Raster) => ({ ...source, layers: source.layers.map(item => item.id === key ? { ...item, key: undefined, pixels: image } : item) });
    change(replace(doc, next), { bytes: diff.bytes, apply: (source, forward) => {
      const current = source.layers.find(item => item.id === key);
      return current ? replace(source, diff.apply(current.pixels, forward)) : source;
    } });
  }
  function stepHistory(forward: boolean) {
    history.step(forward);
    setMask(undefined);
  }
  useEffect(() => {
    if (!active) return;
    const keyboard = (event: KeyboardEvent) => {
      if (event.target instanceof HTMLElement && (event.target.matches('input,select,textarea,[contenteditable]') || event.target.closest('[role=dialog]'))) return;
      if (event.code === 'Space' && (area.current?.matches(':hover') || event.target === document.body)) { space.current = true; event.preventDefault(); }
      if (event.key === 'Escape') {
        if (drag.current || camera.current) cancel();
        else { setMask(undefined); showMask(new Uint8Array(0)); }
      }
      if (event.key === 'Delete') { event.preventDefault(); selectionEdit('消去'); }
      if (event.ctrlKey && event.key.toLowerCase() === 'z') { event.preventDefault(); stepHistory(event.shiftKey); }
    };
    const up = (event: KeyboardEvent) => { if (event.code === 'Space') space.current = false; };
    const blur = () => { space.current = false; cancel(); };
    window.addEventListener('blur', blur);
    window.addEventListener('keydown', keyboard);
    window.addEventListener('keyup', up);
    return () => { window.removeEventListener('blur', blur); window.removeEventListener('keydown', keyboard); window.removeEventListener('keyup', up); };
  });
  function coords(event: { clientX: number; clientY: number }): Point {
    const rect = view.current!.getBoundingClientRect();
    const x = (event.clientX - rect.left) * doc.width / rect.width;
    const y = (event.clientY - rect.top) * doc.height / rect.height;
    if (lasso) return { x, y };
    return { x: clamp(Math.floor(x), 0, doc.width - 1), y: clamp(Math.floor(y), 0, doc.height - 1) };
  }
  function cancel() {
    const pointer = drag.current?.pointer ?? camera.current?.pointer;
    drag.current = null;
    camera.current = null;
    if (pointer !== undefined && area.current?.hasPointerCapture(pointer)) area.current.releasePointerCapture(pointer);
    show();
    showMask();
  }
  function preview(work: Raster) {
    show({ ...doc, layers: doc.layers.map((item, i) => i === index ? { ...item, pixels: work } : item) });
  }
  function draw(work: Raster, a: Point, b: Point) {
    const write = (x: number, y: number) => plot(work, x, y, tool === '消しゴム' ? [0, 0, 0, 0] : paint, brush, currentMask, mirrorX, mirrorY);
    if (tool === 'バケツ' || tool === 'バケツ消去') {
      const replacement = tool === 'バケツ消去' ? [0, 0, 0, 0] as const : paint;
      flood(work, a, [...replacement], tolerance, currentMask);
      if (mirrorX) flood(work, { x: work.width - 1 - a.x, y: a.y }, [...replacement], tolerance, currentMask);
      if (mirrorY) flood(work, { x: a.x, y: work.height - 1 - a.y }, [...replacement], tolerance, currentMask);
      if (mirrorX && mirrorY) flood(work, { x: work.width - 1 - a.x, y: work.height - 1 - a.y }, [...replacement], tolerance, currentMask);
    } else if (tool === '矩形' || tool === '楕円') shape(bounds(a, b), tool === '楕円', filled, write);
    else line(a, b, write);
  }
  function start(event: PointerEvent<HTMLDivElement>) {
    if (camera.current || drag.current) return;
    if (event.button === 1 || (event.button === 0 && space.current)) {
      event.preventDefault();
      event.currentTarget.setPointerCapture(event.pointerId);
      camera.current = { x: event.clientX - cameraView.x, y: event.clientY - cameraView.y, pointer: event.pointerId };
      return;
    }
    if (event.button !== 0 || (!lasso && event.target !== view.current)) return;
    const start = coords(event);
    if (tool === 'スポイト') {
      const composed = paintDocument(doc);
      setColor(hex(Array.from(composed.getContext('2d')!.getImageData(start.x, start.y, 1, 1).data) as ReturnType<typeof rgba>));
      return;
    }
    if (!picking && !writable) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    const work = polygon ? undefined : copy(layer!.pixels);
    drag.current = { pointer: event.pointerId, start, last: start, points: [start], pixels: work, original: layer?.pixels };
    if (work) { draw(work, start, start); preview(work); }
  }

  function move(event: PointerEvent<HTMLDivElement>) {
    if (camera.current?.pointer === event.pointerId) {
      const { x, y } = camera.current;
      setView(view => ({ ...view, x: event.clientX - x, y: event.clientY - y }));
      return;
    }
    const stroke = drag.current;
    if (!stroke || stroke.pointer !== event.pointerId) return;
    const coalesced = event.nativeEvent.getCoalescedEvents?.() ?? [];
    const free = tool === 'ペン' || tool === '消しゴム';
    const samples = (lasso || free) ? [...coalesced, event] : [event];
    let changed = false;
    for (const sample of samples) {
      const point = coords(sample);
      if (stroke.last.x === point.x && stroke.last.y === point.y) continue;
      changed = true;
      if (polygon) {
        if (lasso) stroke.points.push(point);
        else stroke.points[1] = point;
      } else if (stroke.pixels && stroke.original && tool !== 'バケツ' && tool !== 'バケツ消去') {
        if (!free) stroke.pixels.data.set(stroke.original.data);
        draw(stroke.pixels, free ? stroke.last : stroke.start, point);
      }
      stroke.last = point;
    }
    if (!changed) return;
    if (polygon) showMask(maskFor(doc, stroke.points, lasso), lasso ? stroke.points : undefined, directLasso ? currentMask : undefined);
    else if (stroke.pixels) preview(stroke.pixels);
  }

  function finish(event: PointerEvent<HTMLDivElement>) {
    if (camera.current?.pointer === event.pointerId) { camera.current = null; return; }
    const stroke = drag.current;
    if (!stroke || stroke.pointer !== event.pointerId) return;
    move(event);
    drag.current = null;
    if (polygon) {
      const selected = maskFor(doc, stroke.points, lasso);
      if (picking && selected.some(Boolean)) setMask(selected);
      else if (directLasso && writable) {
        const work = copy(layer!.pixels);
        fillMask(work, selected, tool === '投げ縄消し' ? [0, 0, 0, 0] : paint, currentMask);
        pixels(work);
      }
      showMask();
    } else if (stroke.pixels) pixels(stroke.pixels);
  }
  function selectionEdit(action: string) {
    if (!writable || !layer || (!currentMask && action !== '貼付')) return;
    const { x, y, rotation, scale } = transformFields;
    const image = copy(layer.pixels);
    if (action === '貼付') {
      const saved = clipboard.current;
      if (!saved || saved.image.width !== doc.width || saved.image.height !== doc.height) return;
      for (let i = 0; i < saved.mask.length; i++) if (saved.mask[i]) image.data.set(saved.image.data.subarray(i * 4, i * 4 + 4), i * 4);
      pixels(image);
      return;
    }
    if (!currentMask) return;
    if (['選択塗り', '消去', '切取'].includes(action)) {
      if (action === '切取') clipboard.current = { image: layer.pixels, mask: currentMask };
      fillMask(image, currentMask, action === '選択塗り' ? paint : [0, 0, 0, 0]);
      pixels(image);
      redraw(value => value + 1);
      return;
    }
    const flipped = action === '左右反転' || action === '上下反転';
    const result = transform(image, currentMask, flipped ? 0 : x, flipped ? 0 : y, flipped ? 0 : rotation,
      action === '左右反転' ? -1 : flipped ? 1 : scale, action === '上下反転' ? -1 : flipped ? 1 : scale, action === '選択複製');
    pixels(result.output);
    setMask(result.mask);
  }
  function addLayer(image?: Raster) {
    if (doc.layers.length >= 10) { report('レイヤーは最大10枚です'); return; }
    const next = newLayer(doc.width, doc.height, doc.layers.length + 1, image);
    update({ ...doc, layers: [...doc.layers, next] });
    setSelected(next.id);
  }

  return <div className={`drawing${panelOpen ? ' with-panel' : ''}`}>
    <div className="tool-list" role="toolbar" aria-label="描画ツール">{tools.map(value => <button key={value} aria-pressed={tool === value} onClick={() => setTool(value)}>{value}</button>)}</div>
    <div className="draw-tools">
      <div className="row wrap compact">
        <label>色<input type="color" value={color.slice(0, 7)} onChange={event => setColor(event.target.value + color.slice(7))}/></label>
        <NumberField label="A" value={rgba(color)[3]} min={0} max={255} step={1} change={value => setColor(color.slice(0, 7) + value.toString(16).padStart(2, '0'))}/>
        {['ペン', '消しゴム', '直線', '矩形', '楕円'].includes(tool) && <NumberField label="ブラシ px" value={brush} min={1} max={64} step={1} change={setBrush}/>}
        <NumberField label="不透明度 %" value={opacity} min={0} max={100} change={setOpacity}/>
        {tool.startsWith('バケツ') && <NumberField label="許容差" value={tolerance} min={0} max={255} step={1} change={setTolerance}/>}
        {(tool === '矩形' || tool === '楕円') && <Check label="塗りつぶし" checked={filled} change={setFilled}/>}<Check label="左右対称" checked={mirrorX} change={setMirrorX}/><Check label="上下対称" checked={mirrorY} change={setMirrorY}/>
        <button onClick={() => stepHistory(false)} disabled={!history.undo}>Undo</button><button onClick={() => stepHistory(true)} disabled={!history.redo}>Redo</button>
        <button className="panel-toggle" aria-expanded={panelOpen} onClick={() => setPanelOpen(!panelOpen)}>{panelOpen ? '設定を閉じる' : '設定を開く'}</button>
      </div>
    </div>
    <div className="draw-area" ref={area} onContextMenu={event => event.preventDefault()} onPointerDown={start}
      onPointerMove={move} onPointerUp={finish} onPointerCancel={cancel} onLostPointerCapture={() => { if (drag.current || camera.current) cancel(); }}>
      <div className="pixel-surface" style={{ width: doc.width * cameraView.zoom, height: doc.height * cameraView.zoom,
        transform: `translate(${cameraView.x}px,${cameraView.y}px)` }}>
        <canvas aria-label="描画キャンバス" ref={view} width={doc.width} height={doc.height}/>
        <canvas ref={maskView} width={doc.width} height={doc.height} className="draw-overlay" aria-hidden="true"/>
        {grid && cameraView.zoom >= 4 && <div className="pixel-grid" style={{ backgroundSize: `${cameraView.zoom}px ${cameraView.zoom}px` }}/>}
      </div>
    </div>
    <div className="draw-footer row wrap compact">
      <button aria-label="縮小" onClick={() => magnify(false)}>−</button><output aria-label="描画倍率">{Math.round(cameraView.zoom * 100)}%</output>
      <button aria-label="拡大" onClick={() => magnify(true)}>＋</button>
      <button onClick={() => fit(1)}>100%</button><button onClick={() => fit()}>全体表示</button>
      <Check label="グリッド" checked={grid} change={setGrid}/>
      <output>{doc.width} × {doc.height} px</output>
    </div>
    <aside className="drawing-settings" hidden={!panelOpen}>
      {controls}
      <details open><summary>パレット</summary><div className="row wrap palette">{settings.palette.map(value => <button key={value} title={value} aria-label={value} className="swatch" style={{ background: value }} onClick={() => setColor(value)}/>)}
        <button onClick={() => updateSettings({ ...settings, palette: [...new Set([...settings.palette, color])].slice(-48) })}>色を登録</button>
      </div></details>
      <details open><summary>キャンバスサイズ</summary><div className="row wrap compact">
      <NumberField label="幅 px" value={size.width} min={16} max={1024} step={1} change={width => setSize(value => ({ ...value, width }))}/>
      <NumberField label="高 px" value={size.height} min={16} max={1024} step={1} change={height => setSize(value => ({ ...value, height }))}/>
      <Select label="比率" value="" options={['', '1:1', '3:4', '4:3']} change={preset => setSize(preset === '3:4' ? { width: 48, height: 64 } : preset === '4:3' ? { width: 64, height: 48 } : { width: 64, height: 64 })}/>
      <button onClick={() => resizeDoc(size.width, size.height, false)}>切り抜き</button><button onClick={() => resizeDoc(size.width, size.height, true)}>全体拡縮</button>
      <button onClick={() => void downloadPng(paintDocument(doc), 'illustration.png').catch(error => report(message(error)))}>PNG出力</button>
    </div></details>
    <details open><summary>レイヤー {doc.layers.length}/10</summary>
      {doc.direct && <button onClick={() => update({ ...doc, direct: undefined, layers: [newLayer(doc.width, doc.height, 1, doc.direct!.pixels)] })}>編集レイヤーに変換</button>}
      <div className="row wrap">
        <button disabled={doc.layers.length >= 10 || !!doc.direct} onClick={() => addLayer()}>追加</button>
        <button disabled={!layer || doc.layers.length >= 10} onClick={() => {
          const next = { ...layer, id: newId(), name: (layer.name + ' コピー').slice(0, 120) };
          update({ ...doc, layers: [...doc.layers, next] }); setSelected(next.id);
        }}>複製</button>
        <button disabled={!layer || layer.locked || doc.layers.length < 2} onClick={() => update({ ...doc, layers: doc.layers.filter(item => item.id !== layer.id) })}>削除</button>
        {[-1, 1].map(direction => <button key={direction} disabled={!layer || !doc.layers[index + direction]} aria-label={direction === 1 ? '手前へ' : '奥へ'} onClick={() => {
          const layers = [...doc.layers];
          [layers[index], layers[index + direction]] = [layers[index + direction], layers[index]];
          update({ ...doc, layers });
        }}>{direction === 1 ? '↑' : '↓'}</button>)}
        <FileButton label="画像をレイヤーに挿入" accept={imageAccept} choose={file => void readImage(file).then(picture => {
          const ratio = Math.min(1, doc.width / picture.width, doc.height / picture.height);
          const fitted = resize(picture, Math.max(1, Math.round(picture.width * ratio)), Math.max(1, Math.round(picture.height * ratio)), true);
          addLayer(resize(fitted, doc.width, doc.height, false));
        }).catch(error => report(message(error)))}/>
      </div>
      <div className="row wrap">{[...doc.layers].reverse().map(item => <button key={item.id} aria-pressed={layer?.id === item.id} onClick={() => setSelected(item.id)}>{item.name}{item.visible ? '' : ' (非表示)'}</button>)}</div>
      {layer && <div className="row wrap compact">
        <label>レイヤー名<input maxLength={120} value={layer.name} onChange={event => updateLayer({ name: event.target.value })}/></label>
        <Check label="表示" checked={layer.visible} change={visible => updateLayer({ visible })}/>
        <Check label="ロック" checked={layer.locked} change={locked => updateLayer({ locked })}/>
        <NumberField label="レイヤー不透明度 %" min={0} max={100} value={layer.opacity * 100} change={value => updateLayer({ opacity: value / 100 })}/>
      </div>}
    </details>
    <details><summary>選択範囲</summary>
      <div className="row wrap compact">{(['x', 'y', 'rotation', 'scale'] as const).map((key, i) => <NumberField key={key} label={['移動X px', '移動Y px', '回転 °', '拡縮'][i]}
        value={transformFields[key]} min={[-1024, -1024, -180, .05][i]} max={[1024, 1024, 180, 20][i]} change={value => setTransform(old => ({ ...old, [key]: value }))}/>)}</div>
      <div className="row wrap">{['変形を適用', '選択複製', '左右反転', '上下反転', '選択塗り', '消去', '切取', '貼付'].map(action =>
        <button key={action} disabled={!writable || (action === '貼付' ? !clipboard.current : !currentMask)} onClick={() => selectionEdit(action)}>{action}</button>)}
        <button onClick={() => setMask(undefined)}>選択解除</button>
      </div>
    </details>
    {doc.reference && <details><summary>参照画像</summary><div className="row wrap compact">
      {(['x', 'y', 'scale', 'rotation', 'opacity'] as const).map((key, i) => <NumberField key={key} label={['参照X px', '参照Y px', '参照倍率', '参照角度 °', '参照不透明度'][i]}
        min={[-4096, -4096, .05, -180, 0][i]} max={[4096, 4096, 20, 180, 1][i]} value={doc.reference![key]}
        change={value => update({ ...doc, reference: { ...doc.reference!, [key]: value } })}/>)}
      <button disabled={doc.layers.length >= 10} onClick={() => {
        const result = paintDocument({ ...doc, layers: [], direct: undefined }, undefined, true);
        const data = result.getContext('2d')!.getImageData(0, 0, doc.width, doc.height).data;
        addLayer({ width: doc.width, height: doc.height, data });
      }}>通常レイヤーへコピー</button>
      <button onClick={() => update({ ...doc, reference: null })}>参照を外す</button>
    </div></details>}
    </aside>
  </div>;
}
