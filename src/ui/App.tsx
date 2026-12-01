import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { makeDefinition, newId, resetPlacementIds } from '../shared/model.ts';
import type { Catalog, Definition, Settings, World } from '../shared/model.ts';
import { loadCatalog, message, request, send } from '../shared/api.ts';
import { WorldSession } from '../map/session.ts';
import { Dialog } from './fields.tsx';
import { Library } from './Library.tsx';
import { Preferences } from './Preferences.tsx';
import { WorldManager } from './WorldManager.tsx';

const Editor = lazy(() => import('../editor/Editor.tsx').then(module => ({ default: module.Editor })));
const MapPage = lazy(() => import('../map/MapPage.tsx').then(module => ({ default: module.MapPage })));

export function App() {
  const [catalog, setCatalog] = useState<Catalog>();
  const [session, setSession] = useState<WorldSession>();
  const [editor, setEditor] = useState<Definition>();
  const [preferences, setPreferences] = useState(false);
  const [library, setLibrary] = useState(false);
  const [leave, setLeave] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [rename, setRename] = useState<World>();
  const [name, setName] = useState('');
  const saveQueue = useRef<Promise<unknown>>(Promise.resolve());
  const settingsQueue = useRef<Promise<unknown>>(Promise.resolve());
  const saveTime = useRef(Date.now());
  const operation = useRef(false);
  const report = (notice: string) => setNotice(notice);
  async function reload() {
    const next = await loadCatalog();
    setCatalog(next);
    return next;
  }
  useEffect(() => { void reload().catch(error => report(message(error))); }, []);
  useEffect(() => { document.documentElement.dataset.theme = catalog?.settings.theme ?? 'dark'; }, [catalog?.settings.theme]);

  async function open(world: World) {
    if (operation.current) return;
    operation.current = true;
    try {
      if (!world.sample) await send('world/lease', { id: world.id, action: 'claim' });
      const data = await reload();
      const persisted = data.worlds.find(w => w.id === world.id);
      if (!persisted) throw new Error('ワールドが見つかりません');
      setSession(new WorldSession(persisted, data.definitions, report));
      saveTime.current = Date.now();
      report('');
    } catch (error) { report(message(error)); }
    finally { operation.current = false; }
  }

  function save(s = session) {
    if (!s || s.world.sample) return Promise.resolve();
    const version = s.revision;
    const snapshot = structuredClone(s.world);
    saveTime.current = Date.now();
    const next = saveQueue.current.catch(() => undefined).then(async () => {
      await send('world/save', snapshot);
      s.savedRevision = version; s.savedAt = Date.now(); s.saveError = '';
    }).catch(error => {
      s.saveError = `保存失敗 · ${message(error)}`;
      report(s.saveError);
      throw error;
    });
    saveQueue.current = next;
    return next;
  }
  useEffect(() => {
    if (!session || session.world.sample) return;
    const lease = window.setInterval(() => {
      void send('world/lease', { id: session.world.id, action: 'claim' }).catch(error => {
        session.setSpeed(0);
        report(message(error));
      });
    }, 5000);
    const warn = (event: BeforeUnloadEvent) => {
      if (session.dirty) { event.preventDefault(); event.returnValue = ''; }
    };
    const pageHide = (event: PageTransitionEvent) => {
      if (event.persisted) return;
      const tail = saveQueue.current;
      void tail.catch(() => undefined).then(async () => {
        if (session.dirty) await request('world/save', session.world, false, true);
        await request('world/lease', { id: session.world.id, action: 'release' }, false, true);
      }).catch(error => report(message(error)));
    };
    window.addEventListener('beforeunload', warn);
    window.addEventListener('pagehide', pageHide);
    return () => {
      window.clearInterval(lease); window.removeEventListener('beforeunload', warn); window.removeEventListener('pagehide', pageHide);
    };
  }, [session]);
  useEffect(() => {
    if (!session || session.world.sample || !catalog?.settings.worldAuto || leave) return;
    const interval = window.setInterval(() => {
      if (session.dirty && Date.now() - saveTime.current >= catalog.settings.worldInterval * 1000)
        void save(session).catch(() => undefined);
    }, 1000);
    return () => window.clearInterval(interval);
  });

  async function exit(choice: 'save' | 'discard' = 'discard') {
    if (!session || busy) return;
    setBusy(true); session.setSpeed(0);
    try {
      if (choice === 'save') await save(session);
      else await saveQueue.current.catch(() => undefined);
      if (!session.world.sample) await send('world/lease', { id: session.world.id, action: 'release' });
      session.disposed = true;
      setLeave(false); setSession(undefined); setEditor(undefined); report('');
      await reload();
    } catch (error) { report(message(error)); }
    finally { setBusy(false); }
  }
  function run(action: () => Promise<unknown>) {
    void action().catch(error => report(message(error)));
  }
  function settings(next: Settings) {
    setCatalog(previous => previous && ({ ...previous, settings: next }));
    const current = settingsQueue.current.catch(() => undefined).then(() => send('settings', next));
    settingsQueue.current = current;
    void current.catch(error => report(message(error)));
  }
  function edit(def: Definition) {
    session?.setSpeed(0);
    const draft = catalog?.drafts.find(item => item.id === def.id);
    setEditor(draft ?? def); setLibrary(false);
    report('');
  }
  function savedDefinition() {
    return reload().then(data => { session?.syncDefs(data.definitions); });
  }
  function favorite(def: Definition) {
    const current = catalog!.settings;
    const ids = current.favorites.includes(def.id) ? current.favorites.filter(id => id !== def.id) : [...current.favorites, def.id];
    settings({ ...current, favorites: ids });
  }
  async function removeDefinition(def: Definition) {
    const current = session?.world;
    const worlds = [...catalog!.worlds.filter(w => w.id !== current?.id), ...(current ? [current] : [])];
    const uses = worlds.reduce((sum, w) => sum + w.placements.filter(p => p.definition === def.id).length, 0);
    if (!window.confirm(`「${def.name}」を削除しますか？${uses ? ` 配置 ${uses} 件も削除されます。` : ''}`)) return;
    session?.setSpeed(0);
    if (session?.dirty) await save(session);
    await send('definition/delete', { id: def.id, confirmed: true });
    if (session) {
      session.world.placements = session.world.placements.filter(p => p.definition !== def.id);
      delete session.world.timers[def.id];
      session.history.undo = []; session.history.redo = [];
    }
    await savedDefinition();
  }
  async function duplicateDefinition(def: Definition) {
    await send('definition/save', { ...structuredClone(def), id: newId(), name: (def.name + ' コピー').slice(0, 120),
      created: Date.now(), updated: Date.now(), sample: false });
    await savedDefinition();
  }
  const libraryOps = {
    create: () => edit(makeDefinition()), edit, duplicate: (def: Definition) => run(() => duplicateDefinition(def)),
    remove: (def: Definition) => run(() => removeDefinition(def)), favorite,
  };
  async function restore(file: File, full: boolean) {
    session?.setSpeed(0);
    if (session?.dirty) await save(session);
    await settingsQueue.current.catch(() => undefined);
    await request(`import?replace=${full ? 'yes' : 'no'}`, file, true);
    if (full && session) { session.disposed = true; setSession(undefined); setEditor(undefined); }
    await savedDefinition();
  }
  async function location(root: string) {
    session?.setSpeed(0);
    if (session?.dirty) await save(session);
    await settingsQueue.current.catch(() => undefined);
    await send('storage', { root });
  }
  async function renameWorld() {
    if (!rename || !name.trim()) return;
    await send('world/lease', { id: rename.id, action: 'claim' });
    try {
      const latest = (await loadCatalog()).worlds.find(w => w.id === rename.id);
      if (!latest) throw new Error('ワールドがありません');
      await send('world/save', { ...latest, name: name.trim() });
    } finally { await send('world/lease', { id: rename.id, action: 'release' }); }
    setRename(undefined); await reload();
  }
  if (!catalog) return <main className="toolbar">{notice || '読み込み中'}</main>;
  const reloadOnly = async () => { await reload(); };
  return <>
    <Suspense fallback={<main className="toolbar">読み込み中</main>}>{editor ? <Editor key={editor.id} initial={editor} catalog={catalog} reload={reloadOnly} close={() => setEditor(undefined)}
      saved={savedDefinition} updateSettings={settings} report={report}
      liveReference={!!session?.world.placements.some(p => p.definition === editor.id)}/> :
      session ? <MapPage key={session.world.id} session={session} catalog={catalog} library={libraryOps}
        save={() => run(() => save())} exit={() => { session.setSpeed(0); if (session.dirty) setLeave(true); else void exit(); }}
        settings={() => setPreferences(true)} report={report} used={def => settings({ ...catalog.settings, recent: [def.id, ...catalog.settings.recent.filter(id => id !== def.id)].slice(0, 30) })}/> :
        <WorldManager catalog={catalog} open={world => void open(world)} create={world => run(async () => { await send('world/new', world); await open(world); })}
          duplicate={world => run(async () => {
            const next = { ...structuredClone(world), id: newId(), name: (world.name + ' コピー').slice(0, 120), sample: false, updated: Date.now() };
            resetPlacementIds(next);
            await send('world/new', next); await reload();
          })} rename={world => { setRename(world); setName(world.name); }}
          remove={world => { if (window.confirm(`「${world.name}」を削除しますか？`)) run(async () => { await send('world/delete', { id: world.id }); await reload(); }); }}
          settings={() => setPreferences(true)} edit={() => setLibrary(true)}/>}</Suspense>
    {preferences && <Dialog title="設定" close={() => setPreferences(false)}><Preferences catalog={catalog} reload={reloadOnly} update={settings} restore={restore} move={location}/></Dialog>}
    {library && <Dialog title="要素ライブラリ" close={() => setLibrary(false)}><Library catalog={catalog} select={edit} selected={null} {...libraryOps}/></Dialog>}
    {rename && <Dialog title="ワールド名を変更" close={() => setRename(undefined)}><form className="row" onSubmit={event => { event.preventDefault(); run(renameWorld); }}>
      <label>名前<input autoFocus required maxLength={120} value={name} onChange={event => setName(event.target.value)}/></label><button type="submit">保存</button>
    </form></Dialog>}
    {leave && <Dialog title="未保存のワールド" close={() => setLeave(false)}><div className="row wrap">
      <button disabled={busy} className="primary" onClick={() => void exit('save')}>保存して閉じる</button>
      <button disabled={busy} onClick={() => void exit()}>破棄して閉じる</button>
      <button disabled={busy} onClick={() => setLeave(false)}>キャンセル</button>
    </div></Dialog>}
    {notice && <div className="notice" role="status"><span>{notice}</span><button aria-label="通知を閉じる" onClick={() => report('')}>×</button></div>}
  </>;
}
