import type { RendererPreference } from 'pixi.js';

let preferred: RendererPreference[] | undefined;
export function renderingPreference(): RendererPreference[] {
  if (preferred) return preferred;
  const probe = document.createElement('canvas');
  const gl = probe.getContext('webgl2', { failIfMajorPerformanceCaveat: true });
  const rendererInfo = gl?.getExtension('WEBGL_debug_renderer_info');
  const renderer = rendererInfo ? String(gl?.getParameter(rendererInfo.UNMASKED_RENDERER_WEBGL)) : '';
  gl?.getExtension('WEBGL_lose_context')?.loseContext();
  preferred = gl && !/swiftshader|llvmpipe|software rasterizer/i.test(renderer) ? ['webgl', 'canvas'] : ['canvas'];
  return preferred;
}
