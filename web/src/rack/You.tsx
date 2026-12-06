import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import { fromDisplay, inRange, toDisplay, type MeasureKey } from '../body/profile';
import { PhotoError, preparePhoto } from '../photos/prepare';
import { useAccount } from '../account/store';
import { useApp } from '../state/store';
import { onRadioKeys, rovingTab } from '../ui/radioKeys';
import { Camera, Cross } from './Icons';
import { likelySize } from './hooks';
import { MAX_PIECES } from './line';
import { freeLineFor } from './pay';
import { pieceColour, pieceImage, useRack } from './rack';
import { Back } from './Shop';
import { rackTime } from './time';

type Level = 'h1' | 'h2';

export function useReady(): { ready: boolean; missing: string } {
  const photo = useApp((s) => s.photos.front);
  const height = useApp((s) => s.profile.heightCm);
  const weight = useApp((s) => s.profile.weightKg);
  if (!photo) return { ready: false, missing: 'Add a photo' };
  if (!inRange('heightCm', height) || !inRange('weightKg', weight)) return { ready: false, missing: 'Add height and weight' };
  return { ready: true, missing: '' };
}

export function RackList({ level, back }: { level: Level; back: boolean }) {
  const pieces = useRack((s) => s.pieces);
  const remove = useRack((s) => s.remove);
  const go = useRack((s) => s.go);
  const store = useRack((s) => s.store);
  const profile = useApp((s) => s.profile);
  const Heading = level;
  return (
    <section className="rk-panel" aria-labelledby="rk-rack-title">
      {back && <Back label="Store" onClick={() => go(store ? (store.file ? 'store' : 'links') : 'stores')} />}
      <div className="rk-panel-head">
        <Heading id="rk-rack-title" className="rk-h2">
          Rack
        </Heading>
        <span className="rk-meta">
          {pieces.length} of {MAX_PIECES}
        </span>
      </div>
      {pieces.length === 0 ? (
        <div className="rk-empty">
          <p>Empty.</p>
          <button type="button" className="rk-btn rk-btn-outline" onClick={() => go('stores')}>
            Pick a store
          </button>
        </div>
      ) : (
        <ul className="rk-rows">
          {pieces.map((p) => {
            const size = likelySize(p.item, profile);
            const src = pieceImage(p);
            return (
              <li key={p.key} className="rk-row">
                <span className="rk-row-photo">{src ? <img src={src} alt="" width={44} height={59} /> : null}</span>
                <span className="rk-row-text">
                  <span className="rk-row-name" translate="no" data-catalog>
                    {p.item.name}
                  </span>
                  <span className="rk-row-sub" data-catalog>
                    {pieceColour(p)}
                    {size?.kind === 'size' ? ` · ${size.size}` : ''}
                  </span>
                </span>
                <button type="button" className="rk-icon" aria-label={`Remove ${p.item.name}`} onClick={() => remove(p.key)}>
                  <Cross />
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

const KEYS: Record<'height' | 'weight' | 'chest', MeasureKey> = { height: 'heightCm', weight: 'weightKg', chest: 'chestCm' };

function shownValue(key: MeasureKey, value: number | null, units: 'metric' | 'imperial'): string {
  return value === null ? '' : String(toDisplay(key, value, units));
}

function Measure({ field, label, placeholder }: { field: 'height' | 'weight' | 'chest'; label: string; placeholder: string }) {
  const key = KEYS[field];
  const units = useApp((s) => s.profile.units);
  const value = useApp((s) => s.profile[key]);
  const setProfile = useApp((s) => s.setProfile);
  const [text, setText] = useState(() => shownValue(key, value, units));
  const shownUnits = useRef(units);
  useEffect(() => {
    if (shownUnits.current === units) return;
    shownUnits.current = units;
    setText(shownValue(key, value, units));
  }, [units, key, value]);
  const unit = field === 'weight' ? (units === 'metric' ? 'kg' : 'lb') : units === 'metric' ? 'cm' : 'in';
  const change = (e: ChangeEvent<HTMLInputElement>) => {
    const typed = e.target.value;
    setText(typed);
    const n = Number(typed.replace(',', '.'));
    const metric = typed.trim() && Number.isFinite(n) ? fromDisplay(key, n, units) : null;
    setProfile({ [key]: inRange(key, metric) ? metric : null });
  };
  const optional = field === 'chest';
  return (
    <div className="rk-field">
      <label htmlFor={`rk-${field}`} className="rk-label">
        {label}
        {optional && <span className="rk-optional"> (optional)</span>}
      </label>
      <div className="rk-input-unit">
        <input id={`rk-${field}`} className="rk-input" inputMode="decimal" autoComplete="off" value={text} onChange={change} placeholder={placeholder} aria-describedby={`rk-${field}-unit`} />
        <span id={`rk-${field}-unit`} className="rk-unit">
          {unit}
        </span>
      </div>
    </div>
  );
}

function Choice<T extends string>({ label, options, value, onPick }: { label: string; options: [T, string][]; value: T; onPick: (v: T) => void }) {
  return (
    <div role="radiogroup" aria-label={label} className="rk-choice" onKeyDown={onRadioKeys}>
      {options.map(([v, text], i) => (
        <button key={v} type="button" role="radio" aria-checked={v === value} tabIndex={rovingTab(v === value, i, true)} onClick={() => onPick(v)}>
          {text}
        </button>
      ))}
    </div>
  );
}

export function YouPanel({ level, back }: { level: Level; back: boolean }) {
  const photo = useApp((s) => s.photos.front);
  const setPhoto = useApp((s) => s.setPhoto);
  const units = useApp((s) => s.profile.units);
  const sizing = useApp((s) => s.profile.sizing);
  const setProfile = useApp((s) => s.setProfile);
  const go = useRack((s) => s.go);
  const say = useRack((s) => s.say);
  const [loading, setLoading] = useState(false);
  const Heading = level;
  const accept = async (file: File | undefined) => {
    if (!file) return;
    setLoading(true);
    try {
      setPhoto('front', await preparePhoto(file, 'front'));
    } catch (err: unknown) {
      if (err instanceof PhotoError) say(err.message);
      else {
        console.error('[rack] photo could not be prepared', err);
        say("Couldn't open that photo. Try a JPEG or PNG.");
      }
    } finally {
      setLoading(false);
    }
  };
  return (
    <section className="rk-panel" aria-labelledby="rk-you-title">
      {back && <Back label="Rack" onClick={() => go('rack')} />}
      <Heading id="rk-you-title" className="rk-h2">
        You
      </Heading>
      <div className="rk-you">
        <div className="rk-photo" data-photo={photo ? 'ready' : loading ? 'loading' : 'none'}>
          {photo ? (
            <>
              <img src={photo.dataUrl} alt="Your photo" width={112} height={196} />
              <button type="button" className="rk-icon rk-photo-remove" aria-label="Remove photo" onClick={() => setPhoto('front', null)}>
                <Cross />
              </button>
            </>
          ) : (
            <label className="rk-photo-add" aria-busy={loading}>
              <Camera />
              Add photo
              <input
                id="rk-photo-input"
                className="rk-file"
                type="file"
                accept="image/*"
                onChange={(e) => {
                  void accept(e.target.files?.[0]);
                  e.target.value = '';
                }}
              />
            </label>
          )}
        </div>
        <div className="rk-fields">
          <Measure field="height" label="Height" placeholder={units === 'metric' ? '178' : '70'} />
          <Measure field="weight" label="Weight" placeholder={units === 'metric' ? '72' : '160'} />
          <Measure field="chest" label={sizing === 'women' ? 'Bust' : 'Chest'} placeholder="" />
        </div>
      </div>
      <div className="rk-choices">
        <Choice
          label="Units"
          options={[
            ['metric', 'cm · kg'],
            ['imperial', 'in · lb'],
          ]}
          value={units}
          onPick={(v) => setProfile({ units: v })}
        />
        <Choice
          label="Size me as"
          options={[
            ['men', "Men's"],
            ['women', "Women's"],
          ]}
          value={sizing}
          onPick={(v) => setProfile({ sizing: v })}
        />
      </div>
      <p className="rk-note">Only photos of you. Never saved.</p>
    </section>
  );
}

export function TryOnBar({ short }: { short?: boolean }) {
  const n = useRack((s) => s.pieces.length);
  const hasRun = useRack((s) => s.run !== null);
  const start = useRack((s) => s.start);
  const go = useRack((s) => s.go);
  const view = useRack((s) => s.view);
  const account = useAccount((s) => s.view);
  const { ready, missing } = useReady();
  if (n === 0) return null;
  if (hasRun) {
    return (
      <div className="rk-bar">
        <button type="button" className="rk-btn rk-btn-outline" onClick={() => go('wall')}>
          See them on you
        </button>
      </div>
    );
  }
  const note = ready ? freeLineFor(account, n) : missing;
  const onward = () => {
    if (ready) {
      start();
      return;
    }
    if (view !== 'you') go('you');
    requestAnimationFrame(() => document.getElementById(missing === 'Add a photo' ? 'rk-photo-input' : 'rk-height')?.focus());
  };
  return (
    <div className="rk-bar">
      <button type="button" className="rk-btn rk-btn-ink" onClick={onward}>
        {short ? `Try on ${n}` : `Try on ${n} · ${rackTime(n)}`}
      </button>
      {!short && note && <p className="rk-bar-note">{note}</p>}
    </div>
  );
}
