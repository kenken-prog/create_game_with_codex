import { useEffect, useRef, useState } from 'react';
import { definition, editable, newId, states } from '../shared/model.ts';
import type { Catalog, Definition, Material, Settings, VisualState } from '../shared/model.ts';
import { imageUrl, message, send, upload } from '../shared/api.ts';
import { Check, Dialog, FileButton, NumberField, Select, labels } from '../ui/fields.tsx';
import { Drawing, imageAccept } from './Drawing.tsx';
import { AnimationSettings, BasicSettings, HitSettings } from './DefinitionSettings.tsx';
import { Materials } from './Materials.tsx';
import { bitmap, canvas, context, drawPixels, loadDocument, newDocument, newLayer, paintDocument, pngBlob, readImage, resizeDocument, saveDocument, toRaster } from './document.ts';
import type { Document } from './document.ts';
import { resize } from './pixels.ts';
import type { Raster } from './pixels.ts';

const tabs = ['ビジュアル', '基本設定', '当たり判定', 'アニメーション'] as const;
type Slot = 'base' | VisualState;
type Docs = Partial<Record<Slot, Document>> & { base: Document };
const blank = () => newDocument();
export function Editor({ initial, catalog, reload, close, saved, updateSettings, report }: {
  initial: Definition; catalog: Catalog; reload: () => Promise<void>; close: () => void; saved: (def: Definition) => Promise<void>;
  updateSettings: (settings: Settings) => void; report: (message: string) => void;
}) {
  const [def, setDef] = useState(initial);
  const [docs, setDocs] = useState<Docs>({ base: blank() });
  const [ready, setReady] = useState(false);
  const [tab, setTab] = useState<typeof tabs[number]>('ビジュアル');
  const [slot, setSlot] = useState<Slot>('base');
  const [state, setState] = useState<VisualState>('idle');
  const [materials, setMaterials] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const revision = useRef(0);
  const storedRevision = useRef(0);
  const lastEdit = useRef(0);
  const lastSave = useRef(Date.now());
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const closing = useRef(false);
  const drawing = useRef(false);
  const referenced = catalog.worlds.some(world => world.placements.some(p => p.definition === initial.id));
  useEffect(() => {
    let active = true;
    void Promise.all(Object.entries(initial.visuals).map(async ([key, art]) => [key, await loadDocument(art)]))
      .then(entries => { if (active) { setDocs(Object.fromEntries(entries) as Docs); setReady(true); } })
      .catch(error => { if (active) setNotice(message(error)); });
    return () => { active = false; };
  }, [initial]);

  function touch() {
    revision.current++;
    lastEdit.current = Date.now();
    setNotice('未保存');
  }
  function editDefinition(next: Definition) { setDef(next); touch(); }
  function editDoc(key: Slot, next: Document | undefined) {
    setDocs(value => ({ ...value, [key]: next }));
    touch();
  }
  function persist(mode: 'draft' | 'formal' | 'discard') {
    if (mode !== 'draft') closing.current = true;
    const version = revision.current, snapshot = def, documents = docs;
    const operation = queue.current.catch(() => undefined).then(async () => {
      if (mode === 'discard') { await send('draft/delete', { id: def.id }); return; }
      const next = { ...snapshot, visuals: { base: await saveDocument(documents.base, mode === 'draft') } };
      for (const key of states) {
        const doc = documents[key];
        if (doc) Object.assign(next.visuals, { [key]: await saveDocument(doc, mode === 'draft') });
      }
      (mode === 'formal' ? definition : editable).parse(next);
      await send(mode === 'formal' ? 'definition/save' : 'draft/save', next);
      storedRevision.current = version;
      lastSave.current = Date.now();
      setNotice(version === revision.current ? (mode === 'draft' ? '下書き保存済み' : '保存済み') : '未保存');
      return next;
    });
    queue.current = operation;
    return operation;
  }
  useEffect(() => {
    if (!ready || !catalog.settings.draftAuto) return;
    const timer = window.setInterval(() => {
      if (closing.current || drawing.current || revision.current === storedRevision.current ||
        Date.now() - lastSave.current < 30000 || Date.now() - lastEdit.current < 2000) return;
      lastSave.current = Date.now();
      void persist('draft').catch(error => setNotice(`下書き保存失敗 · ${message(error)}`));
    }, 1000);
    return () => window.clearInterval(timer);
  });
  async function finish(mode: 'draft' | 'formal' | 'discard', leave = true) {
    setBusy(true);
    closing.current = true;
    try {
      const next = await persist(mode);
      if (mode === 'formal' && next) await saved(next);
      else await reload();
      if (leave) close();
    } catch (error) { setNotice(message(error)); closing.current = false; }
    finally { setBusy(false); closing.current = false; }
  }
  useEffect(() => {
    const keyboard = (event: KeyboardEvent) => {
      if (event.ctrlKey && event.key.toLowerCase() === 's') {
        event.preventDefault();
        if (ready && !busy && !confirm && !materials) void finish('formal');
      } else if (event.key === 'Escape' && !confirm && !materials && !(event.target instanceof HTMLInputElement)) {
        if (tab !== 'ビジュアル') setConfirm(true);
      }
    };
    const release = () => { drawing.current = false; };
    window.addEventListener('keydown', keyboard);
    window.addEventListener('pointerup', release);
    window.addEventListener('pointercancel', release);
    return () => {
      window.removeEventListener('keydown', keyboard); window.removeEventListener('pointerup', release); window.removeEventListener('pointercancel', release);
    };
  });
  const resizeAll = (width: number, height: number, scale: boolean) => {
    if (width === docs.base.width && height === docs.base.height) return;
    setDocs(Object.fromEntries(Object.entries(docs).map(([key, doc]) => [key, resizeDocument(doc, width, height, scale)])) as Docs);
    touch();
  };
  function insert(picture: Raster) {
    const doc = docs[slot] ?? docs.base;
    const ratio = Math.min(1, doc.width / picture.width, doc.height / picture.height);
    const fitted = resize(picture, Math.max(1, Math.round(picture.width * ratio)), Math.max(1, Math.round(picture.height * ratio)), true);
    const layers = doc.direct ? [newLayer(doc.width, doc.height, 1, doc.direct.pixels)] : doc.layers;
    if (layers.length >= 10) throw new Error('レイヤーは最大10枚です');
    editDoc(slot, { ...doc, direct: undefined, layers: [...layers, newLayer(doc.width, doc.height, layers.length + 1, resize(fitted, doc.width, doc.height, false))] });
  }
  async function direct(picture: Raster) {
    const width = slot === 'base' ? Math.max(16, picture.width) : docs.base.width;
    const height = slot === 'base' ? Math.max(16, picture.height) : docs.base.height;
    const pixels = resize(picture, width, height, slot !== 'base');
    const key = await upload(await pngBlob(drawPixels(pixels)));
    setDocs(old => {
      const revised = slot === 'base' ? Object.fromEntries(Object.entries(old).map(([key, doc]) => [key, resizeDocument(doc, width, height, true)])) as Docs : old;
      return { ...revised, [slot]: { width, height, layers: [], reference: old[slot]?.reference ?? null, direct: { key, pixels } } };
    });
    touch();
  }
  async function useMaterial(item: Material, mode: 'reference' | 'layer' | 'direct') {
    const source = await bitmap(imageUrl(item.image));
    try {
      if (mode === 'reference') {
        const image = canvas(source.width, source.height);
        context(image).drawImage(source, 0, 0);
        const doc = docs[slot] ?? docs.base;
        editDoc(slot, { ...doc, reference: { image: item.image, bitmap: image, x: 0, y: 0, scale: 1, rotation: 0, opacity: .5 } });
      } else {
        const raster = toRaster(source, source.width, source.height);
        if (mode === 'direct') await direct(raster); else insert(raster);
      }
      setMaterials(false);
    } finally { source.close(); }
  }
  const current = docs[slot];
  const editError = (error: unknown) => setNotice(message(error));

  return <main className="editor">
    <header className="toolbar between">
      <div className="row"><button onClick={() => ready ? setConfirm(true) : close()} disabled={busy}>‹ 戻る</button>
        <strong>{def.name || '新規要素'}</strong><output aria-live="polite">{notice}</output></div>
      <div className="row"><button disabled={!ready || busy} onClick={() => void finish('draft', false)}>下書き保存</button>
        <button className="primary" disabled={!ready || busy} onClick={() => void finish('formal')}>正式保存</button></div>
    </header>
    <nav className="toolbar tabs">{tabs.map(key => <button key={key} aria-pressed={key === tab} onClick={() => setTab(key)}>{key}</button>)}</nav>
    {ready && <div className="editor-body">
      <div className="editor-pane">
        <section hidden={tab !== 'ビジュアル'}>
          <div className="row wrap">
            {def.kind === 'entity' && <label>編集中の画像<select value={slot} onChange={event => setSlot(event.target.value as Slot)}>
              <option value="base">通常画像</option>{states.map(key => <option key={key} value={key}>{labels[key]}{docs[key] ? ' ●' : ''}</option>)}
            </select></label>}
            <FileButton label="画像を直接登録" accept={imageAccept} choose={file => void readImage(file).then(direct).catch(editError)}/>
            <FileButton label="画像を参照として開く" accept={imageAccept} choose={file => void readImage(file).then(async picture => {
              const image = drawPixels(picture), key = await upload(await pngBlob(image));
              editDoc(slot, { ...(current ?? newDocument(docs.base.width, docs.base.height)), reference: { image: key, bitmap: image, x: 0, y: 0, scale: 1, rotation: 0, opacity: .5 } });
            }).catch(editError)}/>
            <button onClick={() => setMaterials(true)}>画像素材</button>
            {slot !== 'base' && <button onClick={() => editDoc(slot, undefined)}>差分を外す</button>}
          </div>
          {!current && <div className="row"><button onClick={() => editDoc(slot, newDocument(docs.base.width, docs.base.height))}>空の差分</button>
            <button onClick={() => editDoc(slot, { ...docs.base, layers: docs.base.layers.map(layer => ({ ...layer, id: newId() })) })}>通常画像を複製</button></div>}
          <div onPointerDownCapture={() => { drawing.current = true; }}>
            {Object.entries(docs).map(([key, doc]) => <div key={key} hidden={key !== slot}><Drawing doc={doc} change={document => editDoc(key as Slot, document)}
              resizeDoc={resizeAll} settings={catalog.settings} updateSettings={updateSettings} report={report} active={tab === 'ビジュアル' && key === slot && !confirm && !materials}/></div>)}
          </div>
        </section>
        {tab === '基本設定' && <BasicSettings def={def} change={next => { if (next.kind !== 'entity') setSlot('base'); editDefinition(next); }} tags={catalog.tags} referenced={referenced}/>}
        {tab === '当たり判定' && <HitSettings def={def} change={editDefinition}/>}
        {tab === 'アニメーション' && <AnimationSettings def={def} change={editDefinition} state={state}/>}
      </div>
      <Preview def={def} doc={(def.kind === 'entity' && docs[state]) || docs.base} state={state} changeState={setState}/>
    </div>}
    {materials && <Dialog title="画像素材" close={() => setMaterials(false)}><Materials catalog={catalog} reload={reload} use={(item, mode) => void useMaterial(item, mode).catch(editError)} report={report}/></Dialog>}
    {confirm && <Dialog title="要素エディタを閉じる" close={() => setConfirm(false)}><div className="row wrap">
      <button disabled={busy} onClick={() => void finish('formal')}>正式保存</button>
      <button disabled={busy} onClick={() => void finish('draft')}>下書きのまま閉じる</button>
      <button disabled={busy} onClick={() => void finish('discard')}>破棄</button>
      <button disabled={busy} onClick={() => setConfirm(false)}>キャンセル</button>
    </div></Dialog>}
  </main>;
}
function Preview({ def, doc, state, changeState }: { def: Definition; doc: Document; state: VisualState; changeState: (state: VisualState) => void }) {
  const view = useRef<HTMLCanvasElement>(null);
  const [zoom, setZoom] = useState(1);
  const [play, setPlay] = useState(true);
  const [anchor, setAnchor] = useState(true);
  const [collision, setCollision] = useState(false);
  const [background, setBackground] = useState<'明色' | '暗色' | '透過'>('透過');
  useEffect(() => {
    const dest = view.current!;
    const ctx = context(dest);
    const source = paintDocument(doc);
    const fit = Math.min(160 / def.size.width, 145 / def.size.height, 3) * zoom;
    ctx.clearRect(0, 0, dest.width, dest.height);
    ctx.drawImage(source, 130 - fit * def.size.width * def.anchor.x, 115 - fit * def.size.height * def.anchor.y, def.size.width * fit, def.size.height * fit);
    if (anchor) { ctx.fillStyle = '#f9a349'; ctx.fillRect(126, 114, 8, 2); ctx.fillRect(129, 111, 2, 8); }
    if (collision && def.collision.kind !== 'none') {
      const s = def.collision;
      ctx.strokeStyle = '#68c7ff';
      if (s.kind === 'rect') ctx.strokeRect(130 + (s.x - s.width / 2) * fit, 115 + (s.y - s.height / 2) * fit, s.width * fit, s.height * fit);
      else { ctx.beginPath(); ctx.arc(130 + s.x * fit, 115 + s.y * fit, s.width * fit / 2, 0, Math.PI * 2); ctx.stroke(); }
    }
  }, [def, doc, zoom, anchor, collision, play, state]);
  return <aside className="preview-panel"><h2>プレビュー</h2>
    <canvas aria-label="要素プレビュー" ref={view} width={260} height={200} className={background === '透過' ? 'checker' : ''} style={{ backgroundColor: background === '明色' ? '#ddd' : background === '暗色' ? '#24282b' : undefined }}/>
    {def.kind === 'entity' && <Select label="表示状態" value={state} options={states} change={changeState}/>}
    <Select label="背景" value={background} options={['明色', '暗色', '透過']} change={setBackground}/>
    <NumberField label="倍率" value={zoom} min={.1} max={4} change={setZoom}/>
    <Check label="再生" checked={play} change={setPlay}/><Check label="アンカー" checked={anchor} change={setAnchor}/><Check label="当たり判定" checked={collision} change={setCollision}/>
  </aside>;
}
