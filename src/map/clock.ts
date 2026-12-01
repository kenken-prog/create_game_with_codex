import type { Band } from '../shared/model.ts';

export function withinBand(minute: number, band: Band) {
  if (band.mode === 'always') return true;
  const [start, end] = band.mode === 'day' ? [360, 1080] : band.mode === 'night' ? [1080, 360] : [band.start, band.end];
  return start < end ? minute >= start && minute < end : minute >= start || minute < end;
}
