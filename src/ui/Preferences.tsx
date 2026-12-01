import { useEffect, useState } from 'react';
import type { Catalog, Settings } from '../shared/model.ts';
import { newId } from '../shared/model.ts';
import { exportUrl, message, request, send } from '../shared/api.ts';
import { Check, FileButton, NumberField, Select } from './fields.tsx';

export function Preferences({ catalog, update, reload, restore, move }: {
  catalog: Catalog; update: (settings: Settings) => void; reload: () => Promise<void>;
  restore: (file: File, full: boolean) => Promise<void>; move: (root: string) => Promise<void>;
}) {
  const [storage, setStorage] = useState<{ root: string; bytes: number }>();
  const [root, setRoot] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [tag, setTag] = useState('');
  const [tagId, setTagId] = useState('');
  const { settings } = catalog;
  const refreshStorage = () => request<{ root: string; bytes: number }>('storage').then(setStorage);
  useEffect(() => { void refreshStorage().catch(error => setNotice(message(error))); }, []);
  async function run(operation: () => Promise<void>) {
    setBusy(true); setNotice('');
    try { await operation(); await refreshStorage(); setNotice('完了'); }
    catch (error) { setNotice(message(error)); }
    finally { setBusy(false); }
  }

  return <div className="settings-fields">
    <fieldset><legend>表示</legend>
      <Select label="テーマ" value={settings.theme} options={['light', 'dark']} change={theme => update({ ...settings, theme })}/>
      <Check label="デバッグパネル" checked={settings.debug} change={debug => update({ ...settings, debug })}/>
      {settings.debug && <><Check label="衝突範囲" checked={settings.hitboxes} change={hitboxes => update({ ...settings, hitboxes })}/>
        <Check label="経路" checked={settings.paths} change={paths => update({ ...settings, paths })}/></>}
    </fieldset>
    <fieldset><legend>自動保存</legend>
      <Check label="ワールド自動保存" checked={settings.worldAuto} change={worldAuto => update({ ...settings, worldAuto })}/>
      {settings.worldAuto && <NumberField label="保存間隔 秒" min={10} max={600} step={1} value={settings.worldInterval} change={worldInterval => update({ ...settings, worldInterval })}/>}
      <Check label="下書き自動保存" checked={settings.draftAuto} change={draftAuto => update({ ...settings, draftAuto })}/>
    </fieldset>
    <fieldset><legend>保存先</legend>
      <output className="storage">{storage && `${storage.root} · ${(storage.bytes / 1024 / 1024).toFixed(2)} MiB`}</output>
      <div className="row"><input aria-label="新しい保存先" value={root} onChange={event => setRoot(event.target.value)} placeholder="空のフォルダーの絶対パス"/>
        <button disabled={busy || !root.trim()} onClick={() => void run(() => move(root.trim()))}>保存先を変更</button></div>
    </fieldset>
    <fieldset><legend>データ交換</legend><div className="row wrap">
      <a className="button" href={exportUrl('backup')}>全体バックアップ</a>
      {!busy && <>
        <FileButton accept=".zip,application/zip" label="要素・ワールドZIPを取り込む" choose={file => void run(() => restore(file, false))}/>
        <FileButton accept=".zip,application/zip" label="全体バックアップを復元" choose={file => {
          if (window.confirm('全ワールド・素材・下書き・設定を置き換えます。復元しますか？')) void run(() => restore(file, true));
        }}/>
      </>}
    </div></fieldset>
    <details><summary>タグ管理</summary><div className="row wrap">
      <label>編集対象<select value={tagId} onChange={event => {
        setTagId(event.target.value);
        setTag(catalog.tags.find(item => item.id === event.target.value)?.name ?? '');
      }}><option value="">新規タグ</option>{catalog.tags.filter(item => item.id !== 'ground').map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
      <label>タグ名<input value={tag} maxLength={120} onChange={event => setTag(event.target.value)}/></label>
      <button disabled={busy || !tag.trim()} onClick={() => void run(async () => {
        await send('tag/save', { id: tagId || newId(), name: tag.trim() }); setTag(''); setTagId(''); await reload();
      })}>タグを保存</button>
    </div></details>
    <output aria-live="polite">{notice}</output>
  </div>;
}
