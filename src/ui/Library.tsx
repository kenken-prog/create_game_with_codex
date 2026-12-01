import { useState } from 'react';
import type { Catalog, Definition } from '../shared/model.ts';
import { kinds } from '../shared/model.ts';
import { exportUrl, thumbnailUrl } from '../shared/api.ts';
import { labels, Select } from './fields.tsx';

export function Library({ catalog, selected, select, create, edit, duplicate, remove, favorite }: {
  catalog: Catalog; selected: string | null; select: (def: Definition) => void; create: () => void; edit: (def: Definition) => void;
  duplicate: (def: Definition) => void; remove: (def: Definition) => void; favorite: (def: Definition) => void;
}) {
  const [name, setName] = useState('');
  const [kind, setKind] = useState<Definition['kind'] | ''>('');
  const [source, setSource] = useState('すべて');
  const [tag, setTag] = useState('');
  const [category, setCategory] = useState('');
  const [order, setOrder] = useState('名前順');
  const categories = [...new Set(catalog.definitions.map(def => def.category).filter(Boolean))].sort();
  const { favorites, recent } = catalog.settings;
  const definitions = catalog.definitions.filter(def =>
    def.name.toLocaleLowerCase().includes(name.toLocaleLowerCase()) && (!kind || def.kind === kind) &&
      (!tag || def.tags.includes(tag) || (def.kind === 'terrain' && def.terrain.tags.includes(tag))) && (!category || def.category === category) &&
      (source === 'すべて' || (source === 'サンプル' && def.sample) || (source === 'オリジナル' && !def.sample) ||
       (source === 'お気に入り' && favorites.includes(def.id)) || (source === '最近使用' && recent.includes(def.id))));
  definitions.sort((a, b) => source === '最近使用' ? recent.indexOf(a.id) - recent.indexOf(b.id) :
    order === '作成順' ? b.created - a.created : order === '更新順' ? b.updated - a.updated : a.name.localeCompare(b.name, 'ja'));
  return <div className="library">
    <div className="between"><h2>要素ライブラリ</h2><button className="primary" onClick={create}>＋ 新規</button></div>
    <input aria-label="要素を検索" placeholder="名前で検索" value={name} onChange={event => setName(event.target.value)}/>
    <div className="row wrap compact">
      <Select label="一覧" value={source} options={['すべて', 'サンプル', 'オリジナル', 'お気に入り', '最近使用']} change={setSource}/>
      <Select label="種類" value={kind} options={['', ...kinds]} change={setKind}/>
    </div>
    <details><summary>絞り込み・並べ替え</summary>
      <Select label="カテゴリ" value={category} options={['', ...categories]} change={setCategory}/>
      <label>タグ<select value={tag} onChange={event => setTag(event.target.value)}><option value="">すべて</option>
        {catalog.tags.map(tag => <option key={tag.id} value={tag.id}>{tag.name}</option>)}</select></label>
      <Select label="順序" value={order} options={['名前順', '作成順', '更新順']} change={setOrder}/>
    </details>
    {catalog.drafts.length > 0 && <details><summary>下書き {catalog.drafts.length}</summary>
      {catalog.drafts.map(draft => <button key={draft.id} onClick={() => edit(draft)}>{draft.name || '無題'}</button>)}</details>}
    <div className="library-list">
      {definitions.map(def => <article key={def.id} className={selected === def.id ? 'chosen' : ''}>
        <button className="asset" aria-label={`${def.name}を配置`} title="配置素材に選択" onClick={() => select(def)}>
          <img src={thumbnailUrl(def.visuals.base.image!)} alt="" loading="lazy"/>
          <span><strong>{def.name}</strong><small>{labels[def.kind]}{def.sample ? ' · サンプル' : ''}</small></span>
        </button>
        <div className="asset-actions">
          <button aria-label={`${def.name}のお気に入り`} aria-pressed={favorites.includes(def.id)} onClick={() => favorite(def)}>{favorites.includes(def.id) ? '★' : '☆'}</button>
          {!def.sample && <button onClick={() => edit(def)}>編集</button>}<button onClick={() => duplicate(def)}>複製</button>
          <a className="button" href={exportUrl('element', def.id)}>ZIP</a>
          {!def.sample && <button onClick={() => remove(def)}>削除</button>}
        </div>
      </article>)}
    </div>
  </div>;
}
