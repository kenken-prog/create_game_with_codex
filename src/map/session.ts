import { imageUrl } from '../shared/api.ts';
import type { Definition, Placed, World } from '../shared/model.ts';
import { Clock } from './clock.ts';
import type { Speed } from './clock.ts';
import { MapHistory } from './layout.ts';
import type { Camera, MapEdit } from './layout.ts';
import { Simulation } from './simulation.ts';
import { advance, Population } from './population.ts';
import type { Mask } from './terrain.ts';

export class WorldSession {
  readonly world: World;
  camera: Camera | null = null;
  readonly history = new MapHistory();
  readonly simulation: Simulation;
  readonly touches = new Map<string, number>();
  private readonly population: Population;
  private readonly clock = new Clock();
  private masks = new Map<string, Mask>();
  private pendingMasks = new Set<string>();
  private failedMasks = new Set<string>();
  speed: Speed = 0;
  previousSpeed: Speed = 1;
  revision = 0;
  savedRevision = 0;
  savedAt = 0;
  saveError = '';
  selected = new Set<string>();
  follow: string | null = null;
  report: (message: string) => void;
  disposed = false;
  constructor(world: World, defs: Definition[], report: (message: string) => void) {
    this.world = structuredClone(world);
    this.report = report;
    this.simulation = new Simulation(this.world, new Map(defs.map(def => [def.id, def])), this.masks, report);
    this.population = new Population(this.simulation);
    this.prepareMasks();
  }
  get defs() { return this.simulation.defs; }
  get dirty() { return !this.world.sample && this.revision !== this.savedRevision; }
  mark() { this.revision++; }
  syncDefs(defs: Definition[]) {
    this.simulation.defs = new Map(defs.map(def => [def.id, def]));
    for (const p of this.world.placements) {
      const def = this.defs.get(p.definition);
      if (p.state && def) p.state.hp = Math.min(p.state.hp, def.entity.hp);
    }
    this.invalidate();
  }
  private prepareMasks() {
    const used = new Set<string>();
    for (const p of this.world.placements) {
      const def = this.defs.get(p.definition);
      if (def?.kind === 'terrain' && def.visuals.base.image) used.add(def.visuals.base.image);
    }
    for (const key of this.failedMasks) if (!used.has(key)) this.failedMasks.delete(key);
    for (const key of this.masks.keys()) if (!used.has(key)) this.masks.delete(key);
    for (const key of used) {
      if (this.masks.has(key) || this.pendingMasks.has(key) || this.failedMasks.has(key)) continue;
      this.pendingMasks.add(key);
      void this.loadMask(key).then(mask => {
        if (this.disposed) return;
        this.masks.set(key, mask);
        this.simulation.invalidate();
      }).catch(() => {
        if (this.disposed) return;
        this.failedMasks.add(key);
        this.setSpeed(0);
        this.report('地形画像を読み込めません');
      }).finally(() => this.pendingMasks.delete(key));
    }
  }
  private async loadMask(key: string) {
    const response = await fetch(imageUrl(key));
    if (!response.ok) throw new Error('map image');
    const image = await createImageBitmap(await response.blob());
    try {
      const canvas = new OffscreenCanvas(image.width, image.height);
      const context = canvas.getContext('2d')!;
      context.drawImage(image, 0, 0);
      const rgba = context.getImageData(0, 0, image.width, image.height).data;
      const alpha = new Uint8Array(image.width * image.height);
      for (let i = 0; i < alpha.length; i++) alpha[i] = rgba[i * 4 + 3];
      return { width: image.width, height: image.height, alpha };
    } finally { image.close(); }
  }
  invalidate() {
    this.simulation.invalidate();
    this.prepareMasks();
    this.pruneSelection();
  }
  resetFrameTimer() { this.clock.reset(); }
  setSpeed(speed: Speed) {
    if (speed && this.failedMasks.size) { this.report('地形画像を読み込めません'); return; }
    this.speed = speed;
    if (speed) this.previousSpeed = speed;
    this.clock.reset();
    if (!speed) this.simulation.invalidate();
  }
  pruneSelection() {
    const present = new Set(this.world.placements.map(p => p.id));
    for (const key of this.selected) if (!present.has(key)) this.selected.delete(key);
    for (const p of this.world.placements) if (p.state?.target && !present.has(p.state.target)) p.state.target = null;
    for (const key of this.touches.keys()) if (!present.has(key)) this.touches.delete(key);
    if (this.follow && !present.has(this.follow)) this.follow = null;
  }
  frame(ms: number) {
    let edited = false;
    const steps = this.clock.frame(ms, document.hidden || this.pendingMasks.size ? 0 : this.speed, dt => {
      edited = advance(this.world, this.simulation, this.population, dt) || edited;
    });
    if (steps) this.mark();
    if (edited) this.pruneSelection();
  }
  modify(edit: MapEdit) {
    if (this.world.sample) return;
    this.history.apply(this.world, edit, true);
    this.history.record(edit);
    this.mark();
    this.invalidate();
  }
  undo(forward: boolean) {
    if (this.world.sample || !(forward ? this.history.redo : this.history.undo).length) return;
    if (this.history.step(this.world, forward)) this.report('消滅済みの配置または安全上限のため一部を適用できません');
    this.mark();
    this.invalidate();
  }
  update(p: Placed, patch: Partial<Placed>, replace = false) {
    this.modify({ placements: [{ id: p.id, before: structuredClone(p), after: { ...structuredClone(p), ...patch }, replace }] });
  }
}
