import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import type { Band, Catalog } from '../shared/model.ts';

export function NumberField({ label, value, min, max, step = 'any', change }: {
  label: string; value: number; min: number; max: number; step?: number | 'any'; change: (value: number) => void;
}) {
  const [edit, setEdit] = useState<string | null>(null);
  return <label title={`${min}〜${max}`}>{label}<input type="number" aria-label={label} min={min} max={max} step={step} value={edit ?? Number(value.toFixed(4))}
    onFocus={event => setEdit(event.target.value)} onChange={event => setEdit(event.target.value)}
    onBlur={event => {
      if (event.target.value !== '' && event.target.validity.valid && Number(event.target.value) !== Number(value.toFixed(4))) change(Number(event.target.value));
      setEdit(null);
    }} onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); event.currentTarget.blur(); } }}/></label>;
}
export function Check({ label, checked, change }: { label: string; checked: boolean; change: (checked: boolean) => void }) {
  return <label className="check"><input type="checkbox" checked={checked} onChange={event => change(event.target.checked)}/>{label}</label>;
}
export function Select<T extends string>({ label, value, options, change }: { label: string; value: T; options: readonly T[]; change: (value: T) => void }) {
  return <label>{label}<select aria-label={label} value={value} onChange={event => change(event.target.value as T)}>
    {options.map(key => <option key={key} value={key}>{labels[key] ?? key}</option>)}
  </select></label>;
}
export function TagPicker({ label, values, tags, change }: { label: string; values: string[]; tags: Catalog['tags']; change: (values: string[]) => void }) {
  return <fieldset><legend>{label}</legend><div className="checks">{tags.map(tag => <Check key={tag.id} label={tag.name} checked={values.includes(tag.id)}
    change={checked => change(checked ? [...values, tag.id] : values.filter(id => id !== tag.id))}/>)}</div></fieldset>;
}
export const clockText = (minute: number) => `${Math.floor(minute / 60).toString().padStart(2, '0')}:${(Math.floor(minute) % 60).toString().padStart(2, '0')}`;
export const clockValue = (value: string) => Number(value.slice(0, 2)) * 60 + Number(value.slice(3));
export function Hours({ label, value, change }: { label: string; value: Band; change: (value: Band) => void }) {
  return <fieldset><legend>{label}</legend><Select label="時間帯" value={value.mode} options={['always', 'day', 'night', 'custom']}
    change={mode => change({ ...value, mode })}/>
    {value.mode === 'custom' && <div className="row">{(['start', 'end'] as const).map(key => <label key={key}>{key === 'start' ? '開始' : '終了'}
      <input type="time" value={clockText(value[key])} onChange={event => { if (event.target.value) change({ ...value, [key]: clockValue(event.target.value) }); }}/></label>)}</div>}
  </fieldset>;
}
export function FileButton({ label, accept, choose }: { label: string; accept: string; choose: (file: File) => void }) {
  return <label className="button file">{label}<input aria-label={label} type="file" accept={accept} onChange={event => {
    const file = event.target.files?.[0];
    if (file) choose(file);
    event.target.value = '';
  }}/></label>;
}
export function Dialog({ title, children, close }: { title: string; children: ReactNode; close: () => void }) {
  const panel = useRef<HTMLElement>(null);
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    if (!panel.current?.contains(previous)) panel.current?.focus();
    return () => { if (previous?.isConnected) previous.focus(); };
  }, []);
  return <div className="modal"><section ref={panel} tabIndex={-1} role="dialog" aria-modal="true" aria-label={title} onKeyDown={event => {
    if (event.key === 'Escape') { event.stopPropagation(); close(); return; }
    if (event.key !== 'Tab') return;
    const items = [...event.currentTarget.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled), select:not(:disabled), a[href], summary')]
      .filter(item => item.getClientRects().length);
    const index = items.indexOf(document.activeElement as HTMLElement);
    if (event.shiftKey ? index <= 0 : index < 0 || index === items.length - 1) {
      event.preventDefault();
      (event.shiftKey ? items.at(-1) : items[0])?.focus();
    }
  }}>
    <header className="between"><strong>{title}</strong><button onClick={close} aria-label="閉じる">×</button></header>{children}
  </section></div>;
}

export const labels: Record<string, string> = {
  terrain: '地形', object: 'オブジェクト', entity: 'エンティティ', always: '常時', day: '昼', night: '夜', custom: '時刻指定',
  idle: '待機', move: '移動', rest: '休憩', sleep: '睡眠', none: 'なし', bounce: '跳ねる', walk: '歩行', jelly: 'ゼリー', sway: '風揺れ',
  float: '浮遊', breathe: '呼吸', circle: '円', rect: '矩形', background: '背景', normal: '通常', foreground: '前景',
  guide: 'アタリ・線画', part: 'パーツ', finished: '完成画像', light: 'ライト', dark: 'ダーク',
  Idle: '待機', Wander: '徘徊', Rest: '休憩', Sleep: '睡眠', Approach: '接近', Flee: '逃走', Follow: '追従', MoveCommand: '移動指示',
};
