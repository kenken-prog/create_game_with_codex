import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { PointerEvent } from 'react';
import type { Definition, Point } from '../shared/model.ts';
import { makeDefinition } from '../shared/model.ts';
import { NumberField, Select } from '../ui/fields.tsx';
import { anchorOffset, collisionInImage, imageScale, moveAnchor, setCollision } from './collision.ts';
import { paintDocument } from './document.ts';
import type { Document } from './document.ts';
import { useImageView } from './viewport.ts';

type Handle = { x: -1 | 0 | 1; y: -1 | 0 | 1 };
type Drag = { pointer: number; mode: 'pan' | 'anchor' | 'move' | 'resize'; start: Point; def: Definition; handle?: Handle };

const signs = [-1, 0, 1] as const;
function handles(circle: boolean): Handle[] {
  return signs.flatMap(y => signs.filter(x => circle ? Math.abs(x) + Math.abs(y) === 1 : x || y).map(x => ({ x, y })));
}

export function HitEditor({ def, doc, change }: { def: Definition; doc: Document; change: (def: Definition) => void }) {
  const source = useMemo(() => paintDocument(doc), [doc]);
  const { area, view, setView, fit } = useImageView(def.size.width, def.size.height);
  const canvas = useRef<HTMLCanvasElement>(null);
  const drag = useRef<Drag | null>(null);
  const space = useRef(false);
  const [dimensions, setDimensions] = useState({ width: 1, height: 1 });
  const [selection, setSelection] = useState<'shape' | 'anchor' | null>(null);
  const [draft, setDraft] = useState<Definition>();
  const current = draft ?? def;
  const collision = collisionInImage(current);
  const anchor = anchorOffset(current);
  const units = imageScale(def, doc);
  const xInImage = (anchor.x + current.collision.x) / units.x;
  const yInImage = (anchor.y + current.collision.y) / units.y;
  const [mouseTool, setMouseTool] = useState('crosshair');

  useLayoutEffect(() => {
    const target = area.current!;
    const measure = () => setDimensions({ width: target.clientWidth || 1, height: target.clientHeight || 1 });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(target);
    return () => observer.disconnect();
  }, [area]);

  useLayoutEffect(() => {
    const ctx = canvas.current!.getContext('2d')!;
    const scale = window.devicePixelRatio;
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    ctx.imageSmoothingEnabled = false;
    ctx.clearRect(0, 0, dimensions.width, dimensions.height);
    const screen = (point: Point) => ({ x: view.x + point.x * view.zoom, y: view.y + point.y * view.zoom });
    ctx.drawImage(source, view.x, view.y, def.size.width * view.zoom, def.size.height * view.zoom);
    const mark = (p: Point, color: string) => {
      ctx.fillStyle = color;
      ctx.fillRect(p.x - 4, p.y - 4, 8, 8);
      ctx.strokeStyle = '#182536';
      ctx.strokeRect(p.x - 4, p.y - 4, 8, 8);
    };
    if (collision) {
      const p = screen(collision.center), w = collision.halfWidth * view.zoom, h = collision.halfHeight * view.zoom;
      ctx.beginPath();
      if (collision.circle) ctx.arc(p.x, p.y, w, 0, Math.PI * 2);
      else ctx.rect(p.x - w, p.y - h, w * 2, h * 2);
      ctx.fillStyle = 'rgba(80, 169, 255, 0.27)';
      ctx.fill();
      ctx.strokeStyle = '#7bcaff';
      ctx.lineWidth = 2;
      ctx.stroke();
      if (selection === 'shape') for (const handle of handles(collision.circle))
        mark({ x: p.x + handle.x * w, y: p.y + handle.y * h }, '#a4d9ff');
    }
    const point = screen(anchor);
    if (selection === 'anchor') mark(point, '#ffb569');
    ctx.beginPath();
    ctx.moveTo(point.x - 9, point.y); ctx.lineTo(point.x + 9, point.y);
    ctx.moveTo(point.x, point.y - 9); ctx.lineTo(point.x, point.y + 9);
    ctx.strokeStyle = '#ffb569';
    ctx.stroke();
  });

  function discard() {
    const pointer = drag.current?.pointer;
    drag.current = null;
    setDraft(undefined);
    if (pointer !== undefined && area.current?.hasPointerCapture(pointer)) area.current.releasePointerCapture(pointer);
  }

  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (event.target instanceof HTMLElement && (event.target.matches('input,select,textarea,[contenteditable]') || event.target.closest('[role=dialog]'))) return;
      if (event.code === 'Space' && (event.target === area.current || area.current?.matches(':hover'))) { event.preventDefault(); space.current = true; }
      if (event.key === 'Escape') discard();
    };
    const up = (event: KeyboardEvent) => { if (event.code === 'Space') space.current = false; };
    const blur = () => { space.current = false; discard(); };
    window.addEventListener('keydown', key); window.addEventListener('keyup', up); window.addEventListener('blur', blur);
    return () => { window.removeEventListener('keydown', key); window.removeEventListener('keyup', up); window.removeEventListener('blur', blur); };
  });

  function local(event: PointerEvent<HTMLDivElement>) {
    const box = event.currentTarget.getBoundingClientRect();
    return { x: (event.clientX - box.left - event.currentTarget.clientLeft - view.x) / view.zoom,
      y: (event.clientY - box.top - event.currentTarget.clientTop - view.y) / view.zoom };
  }
  function pick(point: Point) {
    const hit = 10 / view.zoom;
    if (selection === 'anchor') return Math.hypot(point.x - anchor.x, point.y - anchor.y) < hit ? { mode: 'anchor' as const } : null;
    if (!collision) return null;
    const { center, halfWidth, halfHeight, circle } = collision;
    const x = point.x - center.x, y = point.y - center.y;
    if (selection === 'shape') {
      const handle = handles(circle).find(handle => Math.hypot(x - handle.x * halfWidth, y - handle.y * halfHeight) < hit);
      if (handle) return { mode: 'resize' as const, handle };
    }
    const inside = circle ? Math.hypot(x, y) <= halfWidth : Math.abs(x) <= halfWidth && Math.abs(y) <= halfHeight;
    return inside ? { mode: 'move' as const } : null;
  }
  function start(event: PointerEvent<HTMLDivElement>) {
    if (drag.current) return;
    event.currentTarget.focus({ preventScroll: true });
    const pan = event.button === 1 || (event.button === 0 && space.current) || (event.button === 0 && event.shiftKey);
    if (!pan && event.button !== 0) return;
    const point = local(event);
    const picked = pan ? { mode: 'pan' as const } : pick(point);
    if (!picked) { if (selection !== 'anchor') setSelection(null); return; }
    if (!pan && picked.mode !== 'anchor') setSelection('shape');
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { ...picked, pointer: event.pointerId, start: pan ? { x: event.clientX - view.x, y: event.clientY - view.y } : point, def };
  }
  function edited(event: PointerEvent<HTMLDivElement>, action: Drag) {
    const point = local(event);
    const dx = point.x - action.start.x, dy = point.y - action.start.y;
    const original = action.def;
    if (action.mode === 'anchor') {
      const start = anchorOffset(original);
      return moveAnchor(original, { x: start.x + dx, y: start.y + dy });
    }
    const shape = original.collision;
    if (action.mode === 'move') return setCollision(original, { x: shape.x + dx, y: shape.y + dy });
    const { x, y } = action.handle!;
    if (shape.kind === 'circle') {
      const center = collisionInImage(original)!.center;
      const before = Math.hypot(action.start.x - center.x, action.start.y - center.y);
      const after = Math.hypot(point.x - center.x, point.y - center.y);
      return setCollision(original, { width: shape.width + (after - before) * 2 });
    }
    const size = setCollision(original, { width: shape.width + x * dx, height: shape.height + y * dy }).collision;
    return setCollision(original, { width: size.width, height: size.height,
      x: shape.x + x * (size.width - shape.width) / 2, y: shape.y + y * (size.height - shape.height) / 2 });
  }
  function move(event: PointerEvent<HTMLDivElement>) {
    const action = drag.current;
    if (!action) {
      const target = pick(local(event));
      setMouseTool(target?.mode === 'resize' ? (target.handle.x && target.handle.y ? (target.handle.x * target.handle.y > 0 ? 'nwse-resize' : 'nesw-resize') : target.handle.x ? 'ew-resize' : 'ns-resize') :
        target ? 'move' : 'crosshair');
      return;
    }
    if (action.pointer !== event.pointerId) return;
    if (action.mode === 'pan') setView(view => ({ ...view, x: event.clientX - action.start.x, y: event.clientY - action.start.y }));
    else setDraft(edited(event, action));
  }
  function finish(event: PointerEvent<HTMLDivElement>) {
    const action = drag.current;
    if (!action || action.pointer !== event.pointerId) return;
    if (action.mode === 'pan') move(event);
    else {
      const next = edited(event, action);
      if (JSON.stringify([next.anchor, next.collision]) !== JSON.stringify([def.anchor, def.collision])) change(next);
    }
    discard();
  }

  const kind = current.collision.kind;
  const pxWidth = current.collision.width / units.x;
  const dpr = window.devicePixelRatio;

  return <section className="hit-editor">
    <div className="row wrap compact">
      <button aria-pressed={selection === 'anchor'} onClick={() => setSelection(selection === 'anchor' ? null : 'anchor')}>アンカー編集</button>
      <button onClick={() => fit()}>全体表示</button><output>{Math.round(view.zoom * 100)}%</output>
    </div>
    <div ref={area} className="hit-area checker" aria-label="当たり判定作業領域" tabIndex={0} style={{ cursor: drag.current?.mode === 'pan' ? 'grabbing' : mouseTool }}
      title="ホイールでズーム、中ドラッグまたはSpace＋ドラッグでパン"
      onPointerDown={start} onPointerMove={move} onPointerUp={finish} onPointerCancel={discard} onLostPointerCapture={discard} onContextMenu={event => event.preventDefault()}>
      <canvas ref={canvas} width={Math.round(dimensions.width * dpr)} height={Math.round(dimensions.height * dpr)} aria-label="当たり判定プレビュー"/>
    </div>
    <div className="settings-fields hit-fields">
      <Select label="衝突形状" value={kind} options={['none', 'circle', 'rect']} change={kind => { change(setCollision(def, { kind })); setSelection(kind === 'none' ? null : 'shape'); }}/>
      {kind !== 'none' && <>
        <NumberField label="中心 X px" value={xInImage} min={(anchor.x - 8192) / units.x} max={(anchor.x + 8192) / units.x}
          change={x => change(setCollision(def, { x: x * units.x - anchor.x }))}/>
        <NumberField label="中心 Y px" value={yInImage} min={(anchor.y - 8192) / units.y} max={(anchor.y + 8192) / units.y}
          change={y => change(setCollision(def, { y: y * units.y - anchor.y }))}/>
        <NumberField label={kind === 'circle' ? '半径 px' : '幅 px'} value={kind === 'circle' ? pxWidth / 2 : pxWidth}
          min={.01 / units.x / (kind === 'circle' ? 2 : 1)} max={8192 / units.x / (kind === 'circle' ? 2 : 1)}
          change={width => change(setCollision(def, { width: width * units.x * (kind === 'circle' ? 2 : 1) }))}/>
        {kind === 'rect' && <NumberField label="高さ px" value={current.collision.height / units.y} min={.01 / units.y} max={8192 / units.y}
          change={height => change(setCollision(def, { height: height * units.y }))}/>}
        <button onClick={() => change(setCollision(def, { ...makeDefinition(def.kind, def.id).collision, kind }))}>形状をリセット</button>
      </>}
      <NumberField label="アンカー X px" value={anchor.x / units.x} min={0} max={doc.width}
        change={x => change(moveAnchor(def, { x: x * units.x, y: anchor.y }))}/>
      <NumberField label="アンカー Y px" value={anchor.y / units.y} min={0} max={doc.height}
        change={y => change(moveAnchor(def, { x: anchor.x, y: y * units.y }))}/>
    </div>
  </section>;
}
