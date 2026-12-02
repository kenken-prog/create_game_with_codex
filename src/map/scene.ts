import { Application, Container, Graphics, Sprite, Texture, TilingSprite } from 'pixi.js';
import { renderingPreference } from './renderer.ts';
import { imageUrl } from '../shared/api.ts';
import type { Definition, Placed, Point, Settings, World } from '../shared/model.ts';
import { compare, screenToWorld, visualBounds } from './layout.ts';
import type { Camera } from './layout.ts';
import { nightAlpha } from './clock.ts';
import { body } from './terrain.ts';
import { animationPose, phaseFor, stateImage, visibleState } from './animation.ts';

export type SpriteView = { root: Container; graphic: Sprite | TilingSprite; shadow: Graphics; shadowKey: string; phase?: number; tex: Texture };
export function spriteView(texture: Texture, tile = false): SpriteView {
  const root = new Container();
  const shadow = new Graphics();
  const graphic = tile ? new TilingSprite({ texture }) : new Sprite(texture);
  root.addChild(graphic);
  return { root, shadow, graphic, shadowKey: '', tex: texture };
}

const neutral = { x: 1, y: 1, rise: 0, angle: 0 };

export function configureSprite(view: SpriteView, p: Placed, def: Definition, elapsed: number, touch?: number, previewPhase?: number) {
  view.root.position.set(p.x, p.y);
  view.root.scale.set(p.scale);
  view.root.angle = p.rotation;
  const visual = view.graphic;
  const selected = def.animations[def.kind === 'entity' ? visibleState(p) : 'idle'];
  const anim = touch === undefined ? selected : { ...selected, preset: 'bounce' as const, period: .6, amplitude: 15, strength: 15 };
  const pose = anim.preset === 'none' ? neutral : animationPose(anim, touch ?? elapsed, def.size.height,
    touch === undefined ? previewPhase ?? (view.phase ??= phaseFor(p.id)) : 0);
  visual.position.set(0, -pose.rise);
  visual.angle = pose.angle;
  visual.anchor.set(p.tile ? 0 : def.anchor.x, p.tile ? 0 : def.anchor.y);
  if (visual instanceof TilingSprite && p.tile) {
    visual.width = p.tile.width; visual.height = p.tile.height;
    visual.tileScale.set(def.size.width / view.tex.width, def.size.height / view.tex.height);
    visual.scale.set(pose.x, pose.y);
  } else {
    visual.scale.set(def.size.width / view.tex.width * pose.x * (p.state?.facing ?? 1), def.size.height / view.tex.height * pose.y);
  }
  const shadow = def.shadow;
  const shadowKey = def.kind === 'terrain' || !shadow.enabled ? '' : [def.size.width, def.size.height, shadow.width, shadow.height, shadow.x, shadow.y, shadow.opacity].join(':');
  if (view.shadowKey !== shadowKey) {
    view.shadow.clear();
    if (shadowKey) {
      view.shadow.ellipse(shadow.x, shadow.y, def.size.width * shadow.width / 200, def.size.height * shadow.height / 200)
        .fill({ color: 0x0b101a, alpha: shadow.opacity });
      if (!view.shadow.parent) view.root.addChildAt(view.shadow, 0);
    } else view.shadow.removeFromParent();
    view.shadowKey = shadowKey;
  }
}

export type SceneFrame = {
  world: World; camera: Camera; defs: Map<string, Definition>; hidden: Set<string>; selected: Set<string>;
  ghost: Placed | null; area: { from: Point; to: Point } | null; offsets: Map<string, Partial<Placed>>;
  settings: Settings; touches?: Map<string, number>; now?: number; paths?: Map<string, { path: Point[] }>; drawn: (count: number) => void;
};

export function destroySprite(view: SpriteView) {
  view.shadow.destroy();
  view.root.destroy({ children: true });
}

type CachedTexture = { texture: Texture; source: HTMLImageElement; alpha?: Uint8Array; scaled: Map<number, Texture> };

function disposeTexture(asset: CachedTexture) {
  asset.texture.destroy(true);
  for (const texture of asset.scaled.values()) texture.destroy(true);
}
export class Scene {
  readonly app = new Application();
  private worldRoot = new Container();
  private terrain = new Graphics();
  private sprites = new Container();
  private guides = new Graphics();
  private tint = new Graphics();
  private previousOrder: Container[] = [];
  private host?: HTMLElement;
  private views = new Map<string, SpriteView>();
  private textures = new Map<string, CachedTexture>();
  private pending = new Map<string, HTMLImageElement>();
  private dead = false;
  private loaded = false;
  private groundKey = '';
  private raf = 0;
  private definitions?: Map<string, Definition>;

  async open(host: HTMLElement, frame: (ms: number) => SceneFrame, fail: (message: string) => void) {
    this.host = host;
    await this.app.init({ width: host.clientWidth, height: host.clientHeight, background: '#1a2028', antialias: false, resolution: window.devicePixelRatio, autoDensity: true,
      autoStart: false, preference: renderingPreference(), failIfMajorPerformanceCaveat: true, powerPreference: 'high-performance' });
    this.loaded = true;
    if (this.dead) { this.destroy(); return; }
    host.appendChild(this.app.canvas);
    this.app.canvas.setAttribute('aria-label', 'ワールドマップ');
    this.app.canvas.dataset.renderer = this.app.renderer.name;
    this.app.stage.addChild(this.worldRoot);
    this.worldRoot.addChild(this.terrain, this.sprites, this.tint, this.guides);
    const tick = (ms: number) => {
      if (this.dead) return;
      try { this.render(frame(ms), fail); }
      catch (error) { fail(`マップ描画: ${String(error)}`); return; }
      this.raf = requestAnimationFrame(tick);
    };
    this.raf = requestAnimationFrame(tick);
  }
  private getTexture(key: string, pixels: number, fail: (message: string) => void) {
    const existing = this.textures.get(key);
    if (existing) {
      const dimensions = Math.max(existing.texture.width, existing.texture.height);
      if (this.app.renderer.name !== 'canvas' || dimensions <= 256 || pixels * 2 >= dimensions) return existing.texture;
      const limit = Math.max(32, 2 ** Math.ceil(Math.log2(pixels * 2)));
      const scale = limit / dimensions;
      if (scale >= 1) return existing.texture;
      const resized = existing.scaled.get(limit);
      if (resized) return resized;
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(existing.texture.width * scale));
      canvas.height = Math.max(1, Math.round(existing.texture.height * scale));
      const context = canvas.getContext('2d')!;
      context.imageSmoothingEnabled = false;
      context.drawImage(existing.source, 0, 0, canvas.width, canvas.height);
      const texture = Texture.from(canvas);
      texture.source.scaleMode = 'nearest';
      existing.scaled.set(limit, texture);
      return texture;
    }
    if (!this.pending.has(key)) {
      const image = new Image();
      image.onload = () => {
        if (this.dead) return;
        const texture = Texture.from(image);
        texture.source.scaleMode = 'nearest';
        this.textures.set(key, { source: image, texture, scaled: new Map() });
      };
      image.onerror = () => fail(`画像を読み込めません · ${key.slice(0, 12)}`);
      this.pending.set(key, image);
      image.src = imageUrl(key);
    }
    return null;
  }
  isVisible(key: string, x: number, y: number) {
    const image = this.textures.get(key);
    if (!image) return true;
    const { width, height } = image.source;
    if (!image.alpha) {
      const canvas = new OffscreenCanvas(width, height);
      const ctx = canvas.getContext('2d')!;
      ctx.drawImage(image.source, 0, 0);
      const pixels = ctx.getImageData(0, 0, width, height).data;
      image.alpha = new Uint8Array(width * height);
      for (let i = 0; i < image.alpha.length; i++) image.alpha[i] = pixels[i * 4 + 3];
    }
    return image.alpha[Math.floor(y * height) * width + Math.floor(x * width)] > 0;
  }
  private render(frame: SceneFrame, fail: (message: string) => void) {
    const { world, camera, defs, hidden, selected, ghost, offsets, area } = frame;
    if (defs !== this.definitions) {
      this.definitions = defs;
      const images = new Set([...defs.values()].flatMap(def => Object.values(def.visuals).map(art => art?.image)));
      for (const [key, image] of this.pending) if (!images.has(key)) {
        image.onload = null; image.onerror = null;
        this.pending.delete(key);
      }
      for (const [id, view] of this.views) {
        destroySprite(view);
        this.views.delete(id);
      }
      for (const [key, asset] of this.textures) if (!images.has(key)) {
        disposeTexture(asset);
        this.textures.delete(key);
      }
    }
    const screen = this.app.renderer.screen;
    const host = this.host!;
    if (host.clientWidth && host.clientHeight && (screen.width !== host.clientWidth || screen.height !== host.clientHeight))
      this.app.renderer.resize(host.clientWidth, host.clientHeight);
    const top = screenToWorld({ x: 0, y: 0 }, camera), bottom = screenToWorld({ x: screen.width, y: screen.height }, camera);
    this.worldRoot.position.set(camera.x, camera.y);
    this.worldRoot.scale.set(camera.zoom);
    const key = `${world.width}:${world.height}:${world.ground}`;
    if (this.groundKey !== key) {
      this.terrain.clear().rect(0, 0, world.width, world.height).fill(world.ground);
      this.tint.clear().rect(0, 0, world.width, world.height).fill(0x0c1648);
      this.groundKey = key;
    }
    this.tint.alpha = world.overlay ? nightAlpha(world.minute) : 0;
    const active: Placed[] = [];
    for (const p of world.placements) {
      const def = defs.get(p.definition);
      if (!def || hidden.has(p.layer)) continue;
      const candidate = offsets.has(p.id) ? { ...p, ...offsets.get(p.id) } : p;
      const pad = Math.max(candidate.tile?.width ?? 0, candidate.tile?.height ?? 0, def.size.width, def.size.height) * candidate.scale * 2.25;
      if (candidate.x + pad >= top.x && candidate.y + pad >= top.y && candidate.x - pad <= bottom.x && candidate.y - pad <= bottom.y) active.push(candidate);
    }
    active.sort(compare);
    if (ghost) active.push(ghost);
    this.guides.clear();
    const shown = new Set<string>();
    const order: Container[] = [];
    for (const p of active) {
      const def = defs.get(p.definition)!;
      const image = stateImage(def, p);
      if (!image) continue;
      const texture = this.getTexture(image, Math.max(def.size.width, def.size.height) * p.scale * camera.zoom, fail);
      if (!texture) continue;
      let view = this.views.get(p.id);
      if (view && (view.tex !== texture || (view.graphic instanceof TilingSprite) !== !!p.tile)) {
        destroySprite(view);
        view = undefined;
      }
      if (!view) {
        view = spriteView(texture, !!p.tile);
        this.views.set(p.id, view);
      }
      shown.add(p.id);
      const started = frame.touches?.get(p.id);
      const touch = started !== undefined && frame.now !== undefined ? (frame.now - started) / 1000 : undefined;
      if (touch !== undefined && touch >= .6) frame.touches?.delete(p.id);
      configureSprite(view, p, def, world.elapsed, touch !== undefined && touch < .6 ? touch : undefined);
      view.root.alpha = p === ghost ? .55 : 1;
      order.push(view.root);
      if (frame.settings.debug && frame.settings.hitboxes) {
        const hit = body(p, def);
        if (hit?.circle) this.guides.circle(hit.center.x, hit.center.y, hit.halfWidth).stroke({ color: '#ffa77e', width: 1 / camera.zoom });
        else if (hit) {
          const angle = hit.angle * Math.PI / 180, c = Math.cos(angle), s = Math.sin(angle);
          const points = [[-hit.halfWidth, -hit.halfHeight], [hit.halfWidth, -hit.halfHeight], [hit.halfWidth, hit.halfHeight], [-hit.halfWidth, hit.halfHeight]]
            .flatMap(([x, y]) => [hit.center.x + c * x - s * y, hit.center.y + s * x + c * y]);
          this.guides.poly(points, true).stroke({ color: '#ffa77e', width: 1 / camera.zoom });
        }
      }
      const path = frame.settings.debug && frame.settings.paths && frame.paths?.get(p.id)?.path;
      if (path && path.length) {
        this.guides.moveTo(p.x, p.y);
        for (const point of path) this.guides.lineTo(point.x, point.y);
        this.guides.stroke({ color: '#f7d969', width: 1 / camera.zoom });
      }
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
      if (!shown.has(key)) { destroySprite(view); this.views.delete(key); }
    }
    if (order.length !== this.previousOrder.length || order.some((root, index) => root !== this.previousOrder[index])) {
      this.sprites.removeChildren();
      for (const root of order) this.sprites.addChild(root);
      this.previousOrder = order;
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
    for (const view of this.views.values()) destroySprite(view);
    this.views.clear();
    this.app.destroy({ removeView: true }, { children: true });
    for (const asset of this.textures.values()) disposeTexture(asset);
    this.textures.clear();
  }
}
