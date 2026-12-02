import { useLayoutEffect, useRef, useState } from 'react';
import { message, send } from '../shared/api.ts';
import { GROUND, newId, tagUses } from '../shared/model.ts';
import type { Tag } from '../shared/model.ts';
import { Check } from './fields.tsx';

const useNames: Record<Tag['usage'], string> = { terrain: '地形用', behavior: '行動対象用', organize: '整理用' };
const keyOf = (value: string) => value.normalize('NFKC').trim().toLocaleLowerCase('ja');
const matches = (tag: Tag, query: string) => keyOf(tag.name).includes(keyOf(query));

function Usage<T extends Tag['usage'] | ''>({ label, value, all, change }: { label: string; value: T; all?: boolean; change: (usage: T) => void }) {
  return <label>{label}<select aria-label={label} value={value} onChange={event => change(event.target.value as T)}>
    {all && <option value="">すべて</option>}
    {tagUses.map(usage => <option key={usage} value={usage}>{useNames[usage]}</option>)}
  </select></label>;
}

export function TagPicker({ label, values, tags, change, usage, reload }: {
  label: string; values: string[]; tags: Tag[]; change: (values: string[]) => void;
  usage?: Tag['usage']; reload?: () => Promise<void>;
}) {
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<Tag['usage'] | ''>(usage ?? '');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const candidates = tags.filter(tag => (!filter || tag.usage === filter) && matches(tag, query));
  const createUse = filter || usage || 'organize';
  const name = query.trim();
  const latest = useRef<{ values: string[]; change: typeof change } | null>(null);
  useLayoutEffect(() => {
    latest.current = { values, change };
    return () => { latest.current = null; };
  }, [values, change]);
  function toggle(id: string, enabled: boolean) {
    if (enabled && values.length < 128) change([...values, id]);
    else if (!enabled) change(values.filter(value => value !== id));
  }
  async function create() {
    const tag = { id: newId(), name, usage: createUse };
    setBusy(true);
    setNotice('');
    try {
      await send('tag/save', tag);
      await reload?.();
      const picker = latest.current;
      if (picker && picker.values.length < 128) picker.change([...picker.values, tag.id]);
      setQuery(current => current.trim() === name ? '' : current);
    } catch (error) { setNotice(message(error)); }
    finally { setBusy(false); }
  }
  return <fieldset className="tag-picker"><legend>{label}</legend>
    {values.length > 0 && <div className="row wrap tag-chips">{values.map(id =>
      <button type="button" key={id} onClick={() => toggle(id, false)} aria-label={`${tags.find(tag => tag.id === id)?.name ?? id}を外す`}>
        {tags.find(tag => tag.id === id)?.name ?? id} ×
      </button>)}</div>}
    <div className="row wrap"><input aria-label={`${label}の検索`} placeholder="タグを検索" value={query} maxLength={120} onChange={event => setQuery(event.target.value)}/>
      <Usage label={`${label}の用途`} value={filter} change={setFilter} all/>
      {reload && !!name && !tags.some(tag => tag.usage === createUse && keyOf(tag.name) === keyOf(name)) &&
        <button type="button" disabled={busy || values.length >= 128} onClick={() => void create()}>{useNames[createUse]}に追加</button>}
    </div>
    <div className="checks tag-candidates">{candidates.map(tag => <Check key={tag.id} label={tag.name} checked={values.includes(tag.id)}
      change={checked => toggle(tag.id, checked)}/>)}{candidates.length === 0 && <small>一致するタグなし</small>}</div>
    {notice && <output role="alert">{notice}</output>}
  </fieldset>;
}

export function TagManager({ tags, reload }: { tags: Tag[]; reload: () => Promise<void> }) {
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<Tag['usage'] | ''>('');
  const [id, setId] = useState('');
  const [name, setName] = useState('');
  const [usage, setUsage] = useState<Tag['usage']>('organize');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const selected = tags.find(tag => tag.id === id);
  const visible = tags.filter(tag => (!filter || tag.usage === filter) && matches(tag, query));
  function select(value: string) {
    setId(value);
    setName(tags.find(tag => tag.id === value)?.name ?? '');
    setNotice('');
  }
  async function apply(remove: boolean) {
    setBusy(true);
    setNotice('');
    try {
      if (remove) await send('tag/delete', { id });
      else await send('tag/save', { id: id || newId(), name: name.trim(), usage: selected?.usage ?? usage });
      await reload();
      select('');
      setNotice(remove ? '削除しました' : '保存しました');
    } catch (error) { setNotice(message(error)); }
    finally { setBusy(false); }
  }
  return <details><summary>タグ管理</summary>
    <div className="row wrap">
      <input aria-label="管理するタグを検索" value={query} placeholder="タグを検索" onChange={event => setQuery(event.target.value)}/>
      <Usage label="タグ管理の用途" value={filter} change={setFilter} all/>
    </div>
    <div className="row wrap">
      <label>編集対象<select value={id} onChange={event => select(event.target.value)}>
        <option value="">新規タグ</option>
        {(selected && !visible.includes(selected) ? [selected, ...visible] : visible).map(tag =>
          <option key={tag.id} value={tag.id}>{tag.name} · {useNames[tag.usage]}</option>)}
      </select></label>
      {!selected && <Usage label="追加するタグの用途" value={usage} change={setUsage}/>}
      <label>タグ名<input value={name} maxLength={120} disabled={id === GROUND} onChange={event => setName(event.target.value)}/></label>
      <button disabled={busy || !name.trim() || id === GROUND} onClick={() => void apply(false)}>タグを保存</button>
      {selected && <button disabled={busy || id === GROUND} onClick={() => {
        if (window.confirm(`「${selected.name}」を削除しますか？`)) void apply(true);
      }}>タグを削除</button>}
    </div>
    {notice && <output aria-live="polite">{notice}</output>}
  </details>;
}
