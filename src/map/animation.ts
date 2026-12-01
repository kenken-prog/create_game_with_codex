import type { Animation, Definition, Placed, VisualState } from '../shared/model.ts';

export function visibleState(placed: Placed): VisualState {
  const state = placed.state;
  if (state?.moving) return 'move';
  if (state?.action === 'Rest') return 'rest';
  if (state?.action === 'Sleep') return 'sleep';
  return 'idle';
}

export function animationPose(animation: Animation, elapsed: number, height: number, phase = 0) {
  const cycle = ((elapsed / animation.period + phase) % 1 + 1) % 1;
  const sine = Math.sin(2 * Math.PI * cycle);
  const strength = animation.strength / 100, amplitude = animation.amplitude / 100 * height;
  let x = 1, y = 1, rise = 0, angle = 0;
  switch (animation.preset) {
    case 'bounce': {
      rise = Math.sin(cycle * Math.PI) * amplitude;
      const impact = Math.max(0, 1 - Math.min(cycle, 1 - cycle) / .16) * strength;
      x += impact; y -= impact * .75; break;
    }
    case 'walk': rise = Math.abs(sine) * amplitude; angle = sine * strength * 15; break;
    case 'jelly': x += sine * strength * .5; y -= sine * strength * .5; angle = sine * strength * 8; break;
    case 'sway': angle = sine * strength * 20; break;
    case 'float': rise = (.5 + sine * .5) * amplitude; break;
    case 'breathe': x += sine * strength * .2; y += sine * strength * .2; break;
  }
  return { x, y, rise, angle };
}
export const phaseFor = (id: string) => {
  let hash = 0;
  for (let index = 0; index < id.length; index++) hash = (Math.imul(hash, 31) + id.charCodeAt(index)) | 0;
  return (hash >>> 0) / 4294967296;
};
export const stateImage = (def: Definition, p: Placed) => (def.kind === 'entity' ? def.visuals[visibleState(p)]?.image : null) ?? def.visuals.base.image;
