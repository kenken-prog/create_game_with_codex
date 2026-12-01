import { Application, Container, Graphics, Sprite, Texture, TilingSprite } from 'pixi.js';
import { imageUrl } from '../shared/api.ts';
import type { Definition, Placed, Point, Settings, World } from '../shared/model.ts';
import { compare, screenToWorld, visualBounds } from './layout.ts';
import type { Camera } from './layout.ts';

export type SpriteView = { root: Container; graphic: Sprite | TilingSprite; shadow: Graphics; tex: Texture };
export function spriteView(texture: Texture, tile = false): SpriteView {
  const root = new Container();
  const shadow = new Graphics();
  const graphic = tile ? new TilingSprite({ texture }) : new Sprite(texture);
  root.addChild(shadow, graphic);
  return { root, shadow, graphic, tex: texture };
}

export function configureSprite(view: SpriteView, p: Placed, def: Definition) {
  view.root.position.set(p.x, p.y);
  view.root.scale.set(p.scale);
  view.root.angle = p.rotation;
  const visual = view.graphic;
  visual.anchor.set(p.tile ? 0 : def.anchor.x, p.tile ? 0 : def.anchor.y);
  if (visual instanceof TilingSprite && p.tile) {
    visual.width = p.tile.width; visual.height = p.tile.height;
    visual.tileScale.set(def.size.width / view.tex.width, def.size.height / view.tex.height);
  } else {
    visual.width = def.size.width;
    visual.height = def.size.height;
  }
}

export type SceneFrame = {
  world: World; camera: Camera; defs: Map<string, Definition>; hidden: Set<string>; selected: Set<string>;
  ghost: Placed | null; area: { from: Point; to: Point } | null; offsets: Map<string, Partial<Placed>>;
  settings: Settings; drawn: (count: number) => void;
};

type CachedTexture = { texture: Texture; source: HTMLImageElement };
export class Scene {
  readonly app = new Application();
  private worldRoot = new Container();
  private terrain = new Graphics();
  private sprites = new Container();
  private guides = new Graphics();
  private views = new Map<string, SpriteView>();
  private textures = new Map<string, CachedTexture>();
  private pending = new Map<string, HTMLImageElement>();
  private dead = false;
  private loaded = false;
  private groundKey = '';
  private raf = 0;

  async open(host: HTMLElement, frame: (ms: number) => SceneFrame, fail: (message: string) => void) {
    await this.app.init({ resizeTo: host, background: '#1a2028', antialias: false, resolution: window.devicePixelRatio, autoDensity: true,
      autoStart: false, preference: 'webgl', powerPreference: 'high-performance' });
    this.loaded = true;
    if (this.dead) { this.destroy(); return; }
    host.appendChild(this.app.canvas);
    this.app.canvas.setAttribute('aria-label', 'ワールドマップ');
    this.app.stage.addChild(this.worldRoot);
    this.worldRoot.addChild(this.terrain, this.sprites, this.guides);
    const tick = (ms: number) => {
      if (this.dead) return;
      try { this.render(frame(ms), fail); }
      catch (error) { fail(`マップ描画: ${String(error)}`); return; }
      this.raf = requestAnimationFrame(tick);
    };
    this.raf = requestAnimationFrame(tick);
  }
  private getTexture(key: string, fail: (message: string) => void) {
    const existing = this.textures.get(key);
    if (existing) return existing.texture;
    if (!this.pending.has(key)) {
      const image = new Image();
      image.onload = () => {
        if (this.dead) return;
        const texture = Texture.from(image);
        texture.source.scaleMode = 'nearest';
        this.textures.set(key, { source: image, texture });
      };
      image.onerror = () => fail(`画像を読み込めません · ${key.slice(0, 12)}`);
      this.pending.set(key, image);
      image.src = imageUrl(key);
    }
    return null;
  }
  private render(frame: SceneFrame, fail: (message: string) => void) {
    const { world, camera, defs, hidden, selected, ghost, offsets, area } = frame;
    this.app.resize();
    const screen = this.app.renderer.screen;
    const top = screenToWorld({ x: 0, y: 0 }, camera), bottom = screenToWorld({ x: screen.width, y: screen.height }, camera);
    this.worldRoot.position.set(camera.x, camera.y);
    this.worldRoot.scale.set(camera.zoom);
    const key = `${world.width}:${world.height}:${world.ground}`;
    if (this.groundKey !== key) {
      this.terrain.clear().rect(0, 0, world.width, world.height).fill(world.ground);
      this.groundKey = key;
    }
    const active: Placed[] = [];
    for (const p of world.placements) {
      const def = defs.get(p.definition);
      if (!def || hidden.has(p.layer)) continue;
      const candidate = offsets.has(p.id) ? { ...p, ...offsets.get(p.id) } : p;
      const bounds = visualBounds(candidate, def, 6);
      if (bounds.right >= top.x && bounds.bottom >= top.y && bounds.left <= bottom.x && bounds.top <= bottom.y) active.push(candidate);
    }
    active.sort(compare);
    if (ghost) active.push(ghost);
    this.guides.clear();
    const shown = new Set<string>();
    for (const p of active) {
      const def = defs.get(p.definition)!;
      const image = def.visuals.base.image;
      if (!image) continue;
      const texture = this.getTexture(image, fail);
      if (!texture) continue;
      let view = this.views.get(p.id);
      if (view && (view.tex !== texture || (view.graphic instanceof TilingSprite) !== !!p.tile)) {
        view.root.destroy({ children: true });
        view = undefined;
      }
      if (!view) {
        view = spriteView(texture, !!p.tile);
        this.views.set(p.id, view);
      }
      shown.add(p.id);
      configureSprite(view, p, def);
      view.root.alpha = p === ghost ? .55 : 1;
      this.sprites.addChild(view.root);
      if (selected.has(p.id)) {
        const box = visualBounds(p, def);
        const unit = 1 / camera.zoom;
        this.guides.rect(box.left, box.top, box.right - box.left, box.bottom - box.top).stroke({ color: '#80d2ff', width: unit });
        this.guides.circle(p.x, p.y, 4 * unit).fill('#80d2ff');
        this.guides.circle(box.right, box.bottom, 4 * unit).fill('#80d2ff');
        this.guides.circle((box.left + box.right) / 2, box.top - 12 * unit, 4 * unit).fill('#f4b369');
      }
    }
    for (const [key, view] of this.views) {
      if (!shown.has(key)) { view.root.destroy({ children: true }); this.views.delete(key); }
    }
    if (area) {
      const { from, to } = area;
      this.guides.rect(Math.min(from.x, to.x), Math.min(from.y, to.y), Math.abs(to.x - from.x), Math.abs(to.y - from.y))
        .fill({ color: '#73beff', alpha: .15 }).stroke({ color: '#73beff', width: 1 / camera.zoom });
    }
    frame.drawn(shown.size);
    this.app.render();
  }
  dispose() {
    this.dead = true;
    cancelAnimationFrame(this.raf);
    if (this.loaded) this.destroy();
  }
  private destroy() {
    for (const image of this.pending.values()) { image.onload = null; image.onerror = null; }
    this.pending.clear();
    this.app.destroy({ removeView: true }, { children: true });
    for (const { texture } of this.textures.values()) texture.destroy(true);
    this.textures.clear();
  }
}
