import { useEffect, useRef } from 'react';
import type { PointerEvent } from 'react';
import { clamp, normAngle, makeDefinition } from '../shared/model.ts';
import type { Definition, Placed, Point, Settings } from '../shared/model.ts';
import { alongSegment, bound, capacity, compare, distance, fit, makePlacement, screenToWorld, visualBounds, visualLocal, within, worldToScreen, zoomAt } from './layout.ts';
import { stateImage } from './animation.ts';
import { Scene } from './scene.ts';
import type { WorldSession } from './session.ts';

const emptySelection = new Set<string>();

export type Mode = '選択' | '配置' | '連続配置' | '散布';
export type PlacementOptions = { spacing: number; count: number; size: boolean; minScale: number; maxScale: number; angle: boolean; minAngle: number; maxAngle: number; tile: boolean };
export type Metrics = { fps: number; frame: number; count: number; pending: number; entities: number };
export type CanvasTools = { zoom: (factor: number) => void; fit: () => void; cancel: () => void };
type Gesture = { mode: 'pan' | 'move' | 'scale' | 'rotate' | 'stroke' | 'area'; from: Point; last: Point; startScreen: Point; carry: number; originals: Placed[]; placed: Placed[]; camera: Point; definition?: Definition; remaining: number; order: number };
type Props = {
  session: WorldSession; selectedDef: Definition | undefined; mode: Mode; options: PlacementOptions;
  hidden: Set<string>; locked: Set<string>; settings: Settings; observing: boolean; command: string | null; clearCommand: () => void;
  contextMenu: (x: number, y: number, hits: Placed[]) => void; refresh: () => void; report: (notice: string) => void;
  tools: (tools: CanvasTools) => void; metrics: (metrics: Metrics) => void;
};

export function MapCanvas(props: Props) {
  const host = useRef<HTMLDivElement>(null);
  const latest = useRef(props);
  latest.current = props;
  const renderer = useRef<Scene | null>(null);
  const gesture = useRef<Gesture | null>(null);
  const hover = useRef<Point | null>(null);
  const offsets = useRef(new Map<string, Partial<Placed>>());
  const area = useRef<{ from: Point; to: Point } | null>(null);
  const space = useRef(false);
  const { session } = props;

  useEffect(() => {
    const element = host.current!;
    const scene = new Scene();
    renderer.current = scene;
    const fitAll = () => {
      session.camera = fit(session.world, element.clientWidth, element.clientHeight);
      session.follow = null;
      latest.current.refresh();
    };
    if (!session.camera) fitAll();
    const zoom = (factor: number) => {
      session.camera = zoomAt(session.camera!, { x: element.clientWidth / 2, y: element.clientHeight / 2 }, factor);
      session.follow = null; latest.current.refresh();
    };
    const clearGesture = () => { gesture.current = null; hover.current = null; offsets.current.clear(); area.current = null; };
    latest.current.tools({ zoom, fit: fitAll, cancel: clearGesture });
    let frames = 0, drawn = 0, start = performance.now(), last = start;
    const ghost = { ...makePlacement(makeDefinition(), { x: 0, y: 0 }, 0, 0), id: '__ghost' };
    void scene.open(element, ms => {
      session.frame(ms);
      if (session.follow) {
        const target = session.world.placements.find(p => p.id === session.follow);
        if (target) {
          session.camera!.x = element.clientWidth / 2 - target.x * session.camera!.zoom;
          session.camera!.y = element.clientHeight / 2 - target.y * session.camera!.zoom;
        } else session.follow = null;
      }
      const { selectedDef, mode, hidden, settings, command, observing } = latest.current;
      const canGhost = !observing && !session.world.sample && !command && selectedDef && hover.current && (mode === '配置' || mode === '連続配置');
      if (canGhost) Object.assign(ghost, hover.current, { definition: selectedDef.id, layer: selectedDef.kind === 'terrain' ? 'terrain' : 'normal' });
      frames++;
      if (ms - start >= 500) {
        latest.current.metrics({ fps: frames * 1000 / (ms - start), frame: (ms - start) / frames, count: drawn,
          pending: session.simulation.pending.size, entities: session.world.placements.filter(p => p.state).length });
        latest.current.refresh();
        frames = 0; start = ms;
      }
      for (const [id, time] of session.touches) if (ms - time > 600) session.touches.delete(id);
      last = ms;
      return {
        world: session.world, camera: session.camera!, defs: session.defs, hidden, selected: observing ? emptySelection : session.selected,
        ghost: canGhost ? ghost : null, area: area.current, offsets: offsets.current, settings: observing ? { ...settings, debug: false } : settings, touches: session.touches,
        now: last, paths: session.simulation.plans, drawn: count => { drawn = count; },
      };
    }, message => latest.current.report(message)).catch(error => latest.current.report(String(error)));
    const wheel = (event: WheelEvent) => {
      event.preventDefault();
      const rect = element.getBoundingClientRect();
      session.camera = zoomAt(session.camera!, { x: event.clientX - rect.left, y: event.clientY - rect.top }, event.deltaY > 0 ? .85 : 1.18);
      session.follow = null; latest.current.refresh();
    };
    const key = (event: KeyboardEvent) => {
      if (event.target instanceof HTMLElement && (event.target.matches('input,select,textarea,[contenteditable]') || event.target.closest('[role=dialog]'))) return;
      if (event.code === 'Space') { event.preventDefault(); space.current = true; }
    };
    const up = (event: KeyboardEvent) => { if (event.code === 'Space') space.current = false; };
    const visibility = () => { session.resetFrameTimer(); if (document.hidden) space.current = false; };
    element.addEventListener('wheel', wheel, { passive: false });
    window.addEventListener('keydown', key); window.addEventListener('keyup', up); document.addEventListener('visibilitychange', visibility);
    return () => {
      scene.dispose();
      renderer.current = null;
      element.removeEventListener('wheel', wheel);
      window.removeEventListener('keydown', key); window.removeEventListener('keyup', up); document.removeEventListener('visibilitychange', visibility);
    };
  }, [session]);

  const screen = (event: { clientX: number; clientY: number }) => {
    const rect = host.current!.getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  };
  const find = (point: Point) => session.world.placements.filter(p => {
    const def = session.defs.get(p.definition);
    if (!def || props.hidden.has(p.layer) || props.locked.has(p.layer)) return false;
    const local = visualLocal(point, p, def);
    if (p.state?.facing === -1 && !p.tile) local.x = 2 * def.size.width * def.anchor.x - local.x;
    const size = p.tile ?? def.size;
    if (local.x < 0 || local.y < 0 || local.x >= size.width || local.y >= size.height) return false;
    const image = stateImage(def, p);
    return !image || renderer.current?.isVisible(image, (local.x % def.size.width) / def.size.width,
      (local.y % def.size.height) / def.size.height) !== false;
  }).sort((a, b) => compare(b, a));
  function append(drag: Gesture, point: Point, scale?: number, rotation = 0) {
    const def = drag.definition!;
    if (drag.placed.length >= drag.remaining || !within(point, session.world)) return;
    const p = makePlacement(def, point, session.world.elapsed, drag.order + drag.placed.length + 1, Math.random, scale);
    p.rotation = rotation;
    drag.placed.push(p);
  }
  function start(event: PointerEvent<HTMLDivElement>) {
    if (!session.camera) return;
    const pixel = screen(event), point = screenToWorld(pixel, session.camera);
    const startDrag = (mode: Gesture['mode'], originals: Placed[] = []) => {
      event.currentTarget.setPointerCapture(event.pointerId);
      const next: Gesture = { mode, from: point, last: point, startScreen: pixel, carry: 0, originals, placed: [],
        camera: { x: session.camera!.x, y: session.camera!.y }, definition: props.selectedDef,
        remaining: capacity(session.world, props.selectedDef?.kind === 'entity'), order: session.world.placements.reduce((max, p) => Math.max(max, p.order), 0) };
      gesture.current = next;
      return next;
    };
    if (event.button === 1 || (event.button === 0 && space.current)) {
      event.preventDefault(); session.follow = null; startDrag('pan'); return;
    }
    if (event.button !== 0 || props.observing) return;
    props.contextMenu(0, 0, []);
    if (props.command) {
      const target = session.world.placements.find(p => p.id === props.command);
      if (target) { session.simulation.issue(target, point); session.mark(); }
      props.clearCommand(); props.refresh(); return;
    }
    if (!session.world.sample && props.mode !== '選択' && props.selectedDef) {
      const def = props.selectedDef;
      if (capacity(session.world, def.kind === 'entity') <= 0) { props.report('配置の安全上限に達しました'); return; }
      if (props.mode === '散布' || (props.mode === '配置' && def.kind === 'terrain' && props.options.tile)) {
        session.setSpeed(0);
        startDrag('area');
        area.current = { from: point, to: point };
      } else {
        if (props.mode === '連続配置' && def.kind === 'terrain') session.setSpeed(0);
        const drag = startDrag('stroke');
        append(drag, point);
      }
      return;
    }
    const active = session.world.placements.filter(p => session.selected.has(p.id) && !props.locked.has(p.layer) && !props.hidden.has(p.layer));
    if (active.length === 1 && !event.shiftKey && !session.world.sample) {
      const p = active[0], def = session.defs.get(p.definition)!;
      const box = visualBounds(p, def);
      const corner = worldToScreen({ x: box.right, y: box.bottom }, session.camera);
      const top = worldToScreen({ x: (box.left + box.right) / 2, y: box.top }, session.camera);
      if (distance(pixel, corner) <= 8) { startDrag('scale', active.map(p => structuredClone(p))); return; }
      if (distance(pixel, { x: top.x, y: top.y - 12 }) <= 8) { startDrag('rotate', active.map(p => structuredClone(p))); return; }
    }
    const found = find(point)[0];
    if (!found) { if (!event.shiftKey) session.selected.clear(); }
    else if (event.shiftKey && session.selected.has(found.id)) session.selected.delete(found.id);
    else {
      if (!event.shiftKey && !session.selected.has(found.id)) session.selected.clear();
      session.selected.add(found.id);
      if (!session.world.sample) startDrag('move', session.world.placements.filter(p => session.selected.has(p.id) && !props.locked.has(p.layer)).map(p => structuredClone(p)));
    }
    props.refresh();
  }

  function move(event: PointerEvent<HTMLDivElement>) {
    if (!session.camera) return;
    const pixel = screen(event), point = screenToWorld(pixel, session.camera);
    hover.current = within(point, session.world) ? point : null;
    const drag = gesture.current;
    if (!drag) return;
    if (drag.mode === 'pan') {
      session.camera.x = drag.camera.x + pixel.x - drag.startScreen.x;
      session.camera.y = drag.camera.y + pixel.y - drag.startScreen.y;
    } else if (drag.mode === 'stroke' && props.mode === '連続配置') {
      const next = alongSegment(drag.last, point, props.options.spacing, drag.carry);
      next.points.forEach(point => append(drag, point));
      drag.carry = next.carry;
    } else if (drag.mode === 'area') area.current = { from: drag.from, to: point };
    else if (drag.originals.length && distance(pixel, drag.startScreen) > 2) {
      if (drag.originals.length > 1 && session.speed) session.setSpeed(0);
      const dx = point.x - drag.from.x, dy = point.y - drag.from.y;
      for (const p of drag.originals) {
        if (drag.mode === 'move') offsets.current.set(p.id, bound({ x: p.x + dx, y: p.y + dy }, session.world));
        if (drag.mode === 'scale') offsets.current.set(p.id, { scale: clamp(p.scale * distance(point, p) / Math.max(1, distance(drag.from, p)), .05, 20) });
        if (drag.mode === 'rotate') offsets.current.set(p.id, { rotation: normAngle(p.rotation + (Math.atan2(point.y - p.y, point.x - p.x) - Math.atan2(drag.from.y - p.y, drag.from.x - p.x)) * 180 / Math.PI) });
      }
    }
    drag.last = point;
  }

  function finish(event: PointerEvent<HTMLDivElement>) {
    const drag = gesture.current;
    if (!drag) return;
    move(event);
    if (drag.mode === 'area') {
      const a = bound(drag.from, session.world), b = bound(drag.last, session.world);
      const left = Math.min(a.x, b.x), top = Math.min(a.y, b.y), width = Math.abs(a.x - b.x), height = Math.abs(a.y - b.y);
      if (width >= 1 && height >= 1) {
        if (props.options.tile && drag.definition?.kind === 'terrain' && props.mode !== '散布') {
          append(drag, { x: left, y: top }, 1);
          if (drag.placed.length) drag.placed[0].tile = { width, height };
        } else {
          const { size, minScale, maxScale, angle, minAngle, maxAngle, count } = props.options;
          if ((size && minScale > maxScale) || (angle && minAngle > maxAngle)) props.report('最小値は最大値以下にしてください');
          else for (let i = 0; i < count; i++) append(drag, { x: left + Math.random() * width, y: top + Math.random() * height },
            size ? minScale + Math.random() * (maxScale - minScale) : undefined,
            angle ? minAngle + Math.random() * (maxAngle - minAngle) : 0);
        }
      }
    }
    const changes = drag.placed.map(p => ({ id: p.id, after: p, before: undefined as Placed | undefined }));
    for (const p of drag.originals) {
      const offset = offsets.current.get(p.id);
      if (offset) changes.push({ id: p.id, before: p, after: { ...p, ...offset } });
    }
    if (drag.placed.length > capacity(session.world, drag.definition?.kind === 'entity')) {
      props.report('配置の安全上限に達しました');
    } else if (changes.length) {
      session.modify({ placements: changes });
      if (drag.placed.length === 1) { session.selected.clear(); session.selected.add(drag.placed[0].id); }
    }
    gesture.current = null; offsets.current.clear(); area.current = null;
    props.refresh();
  }
  return <div className="map-canvas" ref={host} onPointerDown={start} onPointerMove={move} onPointerUp={finish}
    onPointerLeave={() => { if (!gesture.current) hover.current = null; }}
    onPointerCancel={() => { gesture.current = null; offsets.current.clear(); area.current = null; }}
    onContextMenu={event => { event.preventDefault(); if (session.camera && !props.observing) props.contextMenu(event.clientX, event.clientY, find(screenToWorld(screen(event), session.camera))); }}/>
}
