import { useLayoutEffect, useRef, useState } from 'react';
import type { Point } from '../shared/model.ts';
import { clamp } from '../shared/model.ts';

export type View = { x: number; y: number; zoom: number };
const zoomLevels = [.03125, .0625, .125, .25, .333333, .5, .666667, .75, ...Array.from({ length: 64 }, (_, index) => index + 1)];

export function fitImage(width: number, height: number, areaWidth: number, areaHeight: number): View {
  const max = Math.min(Math.max(1, areaWidth - 16) / width, Math.max(1, areaHeight - 16) / height, 64);
  const zoom = max >= 1 ? Math.floor(max) : max;
  return { zoom, x: (areaWidth - width * zoom) / 2, y: (areaHeight - height * zoom) / 2 };
}

export function zoomAt(view: View, point: Point, zoom: number): View {
  return { zoom, x: point.x - (point.x - view.x) * zoom / view.zoom, y: point.y - (point.y - view.y) * zoom / view.zoom };
}
export const nextZoom = (value: number, up: boolean) => (up ? zoomLevels.find(level => level > value + .00001) :
  zoomLevels.findLast(level => level < value - .00001)) ?? clamp(value * (up ? 1.25 : .8), .02, 64);

export function useImageView(width: number, height: number, active = true) {
  const area = useRef<HTMLDivElement>(null);
  const [view, setView] = useState<View>({ x: 0, y: 0, zoom: 1 });
  const fitted = useRef('');
  const imageSize = `${width}:${height}`;
  function fit(zoom?: number) {
    const box = area.current;
    if (!box?.clientWidth || !box.clientHeight) return;
    const fittedView = fitImage(width, height, box.clientWidth, box.clientHeight);
    setView(zoom === undefined ? fittedView : { zoom, x: (box.clientWidth - width * zoom) / 2, y: (box.clientHeight - height * zoom) / 2 });
    fitted.current = imageSize;
  }
  useLayoutEffect(() => {
    if (!active || !area.current) return;
    const box = area.current;
    const initialize = () => { if (fitted.current !== imageSize) fit(); };
    initialize();
    const observer = new ResizeObserver(initialize);
    observer.observe(box);
    const wheel = (event: WheelEvent) => {
      event.preventDefault();
      const bounds = box.getBoundingClientRect();
      setView(view => zoomAt(view, { x: event.clientX - bounds.left - box.clientLeft, y: event.clientY - bounds.top - box.clientTop }, nextZoom(view.zoom, event.deltaY < 0)));
    };
    box.addEventListener('wheel', wheel, { passive: false });
    return () => { observer.disconnect(); box.removeEventListener('wheel', wheel); };
  }, [width, height, active, imageSize]);
  function magnify(up: boolean) {
    const box = area.current;
    if (box) setView(view => zoomAt(view, { x: box.clientWidth / 2, y: box.clientHeight / 2 }, nextZoom(view.zoom, up)));
  }
  return { area, view, setView, fit, magnify };
}
