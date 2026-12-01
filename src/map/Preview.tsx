import { useEffect, useRef } from 'react';
import { Application, Graphics, Texture } from 'pixi.js';
import { renderingPreference } from './renderer.ts';
import type { Definition, VisualState } from '../shared/model.ts';
import { configureSprite, destroySprite, spriteView } from './scene.ts';
import type { SpriteView } from './scene.ts';
import { makePlacement } from './layout.ts';

type Props = { def: Definition; source: HTMLCanvasElement; state: VisualState; zoom: number; play: boolean; anchor: boolean; collision: boolean; report: (error: string) => void };
export function RenderPreview(props: Props) {
  const host = useRef<HTMLDivElement>(null);
  const model = useRef(props);
  model.current = props;
  useEffect(() => {
    let canceled = false, raf = 0;
    let view: SpriteView | undefined, image: HTMLCanvasElement | undefined;
    const app = new Application();
    const open = async () => {
      await app.init({ width: 260, height: 200, backgroundAlpha: 0, antialias: false, autoStart: false, preference: renderingPreference(), failIfMajorPerformanceCaveat: true });
      if (canceled) { app.destroy({ removeView: true }, { children: true }); return; }
      host.current!.appendChild(app.canvas);
      app.canvas.setAttribute('aria-label', '要素プレビュー');
      const markers = new Graphics();
      app.stage.addChild(markers);
      let elapsed = 0;
      let previous = performance.now();
      const layout = makePlacement(model.current.def, { x: 130, y: 117 }, 0, 0);
      const tick = (ms: number) => {
        const { def, source, state, zoom, play, anchor, collision } = model.current;
        if (play) elapsed += Math.min(.05, (ms - previous) / 1000);
        previous = ms;
        if (source !== image) {
          if (view) { destroySprite(view); view.tex.destroy(true); }
          image = source;
          const texture = Texture.from(source);
          texture.source.scaleMode = 'nearest';
          view = spriteView(texture);
          app.stage.addChildAt(view.root, 0);
        }
        if (!view) return;
        const scale = Math.min(166 / def.size.width, 145 / def.size.height, 3) * zoom;
        const position = { x: 130, y: def.anchor.y * 75 + 72 };
        const placement = { ...layout, ...position, scale };
        if (def.kind === 'entity' && !placement.state) placement.state = makePlacement(def, position, 0, 0).state;
        if (def.kind !== 'entity') placement.state = undefined;
        if (placement.state) {
          placement.state.action = state === 'sleep' ? 'Sleep' : state === 'rest' ? 'Rest' : 'Idle';
          placement.state.moving = state === 'move';
        }
        configureSprite(view, placement, def, elapsed, undefined, 0);
        markers.clear();
        if (anchor) markers.rect(position.x - 4, position.y - 1, 8, 2).rect(position.x - 1, position.y - 4, 2, 8).fill('#ffb569');
        if (collision && def.collision.kind !== 'none') {
          const s = def.collision, x = position.x + s.x * scale, y = position.y + s.y * scale;
          if (s.kind === 'circle') markers.circle(x, y, s.width * scale / 2);
          else markers.rect(x - s.width * scale / 2, y - s.height * scale / 2, s.width * scale, s.height * scale);
          markers.stroke({ color: '#70c6ff', width: 1 });
        }
        app.render();
        raf = requestAnimationFrame(tick);
      };
      raf = requestAnimationFrame(tick);
    };
    void open().catch(error => model.current.report(String(error)));
    return () => {
      canceled = true;
      cancelAnimationFrame(raf);
      if (app.renderer) {
        if (view) { destroySprite(view); view.tex.destroy(true); }
        app.destroy({ removeView: true }, { children: true });
      }
    };
  }, []);
  return <div className="preview-canvas" ref={host}/>;
}
