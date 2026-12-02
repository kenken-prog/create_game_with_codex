import { useState } from 'react';
import { thumbnailUrl, message, send, upload } from '../shared/api.ts';
import { materialTypes, newId } from '../shared/model.ts';
import type { Catalog, Material } from '../shared/model.ts';
import { FileButton, Select, labels } from '../ui/fields.tsx';
import { TagPicker } from '../ui/Tags.tsx';
import { imageAccept } from './Drawing.tsx';
import { drawPixels, pngBlob, readImage } from './document.ts';

export function Materials({ catalog, reload, use, report }: {
  catalog: Catalog; reload: () => Promise<void>; use: (item: Material, mode: 'reference' | 'layer' | 'direct') => void; report: (message: string) => void;
}) {
  const [kind, setKind] = useState<Material['kind']>('guide');
  const [tags, setTags] = useState<string[]>([]);
  const [name, setName] = useState('');
  const [filter, setFilter] = useState<Material['kind'] | ''>('');
  const [filterTag, setFilterTag] = useState('');
  const [busy, setBusy] = useState(false);
  const [legacy, setLegacy] = useState(false);
  async function add(file: File) {
    setBusy(true);
    try {
      const png = await pngBlob(drawPixels(await readImage(file)));
      await send('material/save', { id: newId(), name: name.trim() || file.name.slice(0, 120), kind, tags, image: await upload(png), sample: false });
      await reload();
      setName('');
    } catch (error) { report(message(error)); }
    finally { setBusy(false); }
  }
  const items = catalog.materials.filter(item => (legacy || !item.sample) && (!filter || item.kind === filter) && (!filterTag || item.tags.includes(filterTag)));
  return <div className="materials">
    <div className="row wrap">
      {catalog.materials.some(item => item.sample) && <label><input type="checkbox" checked={legacy} onChange={event => setLegacy(event.target.checked)}/>旧同梱素材を表示</label>}
      <Select label="素材種類" value={filter} options={['', ...materialTypes]} change={setFilter}/>
      <label>タグ<select value={filterTag} onChange={event => setFilterTag(event.target.value)}><option value="">すべて</option>{catalog.tags.map(tag => <option key={tag.id} value={tag.id}>{tag.name}</option>)}</select></label>
    </div>
    {items.length === 0 && <small>画像素材なし</small>}
    <div className="material-list">{items.map(item => <article key={item.id}>
      <img src={thumbnailUrl(item.image)} alt="" loading="lazy"/>
      <div><strong>{item.name}</strong><small>{labels[item.kind]}{item.sample ? ' · 旧同梱' : ''}</small>
        <div className="row wrap">
          <button onClick={() => use(item, 'reference')}>参照</button><button onClick={() => use(item, 'layer')}>レイヤー</button>
          <button onClick={() => use(item, 'direct')}>通常画像</button>
          {!item.sample && <button onClick={() => {
            if (window.confirm(`「${item.name}」を削除しますか？`)) void send('material/delete', { id: item.id }).then(reload).catch(error => report(message(error)));
          }}>削除</button>}
        </div>
      </div>
    </article>)}</div>
    <details><summary>素材を登録</summary><div className="row wrap">
      <label>素材名<input value={name} maxLength={120} onChange={event => setName(event.target.value)}/></label>
      <Select label="登録種類" value={kind} options={materialTypes} change={setKind}/>
      {!busy && <FileButton label="素材画像を選択" accept={imageAccept} choose={file => void add(file)}/>}
    </div><TagPicker label="登録タグ" tags={catalog.tags} reload={reload} values={tags} change={setTags}/></details>
  </div>;
}
