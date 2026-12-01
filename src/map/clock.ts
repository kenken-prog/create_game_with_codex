import type { Band } from '../shared/model.ts';

export function withinBand(minute: number, band: Band) {
  if (band.mode === 'always') return true;
  const [start, end] = band.mode === 'day' ? [360, 1080] : band.mode === 'night' ? [1080, 360] : [band.start, band.end];
  return start < end ? minute >= start && minute < end : minute >= start || minute < end;
}

export const tick = 1 / 30;
export const speeds = [0, .5, 1, 2, 5] as const;
export type Speed = typeof speeds[number];
export class Clock {
  private last: number | null = null;
  private remainder = 0;
  reset() { this.last = null; this.remainder = 0; }
  frame(ms: number, speed: Speed, step: (dt: number) => void) {
    const previous = this.last;
    this.last = ms;
    if (previous === null || !speed || ms - previous > 1000) { this.remainder = 0; return 0; }
    this.remainder += Math.min((ms - previous) * speed / 1000, tick * 10);
    let count = 0;
    while (this.remainder + 1e-9 >= tick && count < 10) {
      step(tick); this.remainder -= tick; count++;
    }
    return count;
  }
}
export function nightAlpha(minute: number) {
  if (minute < 300 || minute >= 1140) return .45;
  if (minute < 420) return .45 * (420 - minute) / 120;
  if (minute >= 1020) return .45 * (minute - 1020) / 120;
  return 0;
}
