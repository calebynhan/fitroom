import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { colorLabel, formatPrice, type CatalogItem, type Shape } from '../catalog/types';
import { fetchProduct } from '../catalog/fetchProduct';
import { onRadioKeys, rovingTab } from '../ui/radioKeys';
import { BackArrow, Chevron, Plus, Tick } from './Icons';
import { canTryOn, loadShelf, pieceKey, useRack } from './rack';
import type { Store } from './stores';

const SHAPE_TABS: [Shape, string][] = [
  ['tee', 'Tees'],
  ['sweater', 'Long sleeves'],
  ['shirt', 'Shirts'],
  ['tank', 'Tanks'],
  ['dress', 'Dresses'],
  ['pants', 'Pants'],
  ['shorts', 'Shorts'],
  ['skirt', 'Skirts'],
];

export function tabsFor(items: CatalogItem[]): [string, string][] {
  const shapes = SHAPE_TABS.filter(([shape]) => items.some((i) => i.shape === shape));
  return shapes.length > 1 ? [['all', 'All'], ...shapes] : [];
}

export function Back({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button type="button" className="rk-back" data-back onClick={onClick}>
      <BackArrow />
      {label}
    </button>
  );
}

export function StoresList({ stores }: { stores: Store[] | null }) {
  const openStore = useRack((s) => s.openStore);
  return (
    <section className="rk-screen" aria-labelledby="rk-stores-title">
      <h1 id="rk-stores-title" className="rk-h1">
        Pick a store
      </h1>
      <ul className="rk-stores" aria-busy={stores === null}>
        {(stores ?? []).map((s) => (
          <li key={s.key}>
            <button type="button" className="rk-store" onClick={() => openStore(s)}>
              <span className="rk-store-name" translate="no" data-catalog>
                {s.name}
              </span>
              <Chevron />
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function LinkStore({ store }: { store: Store }) {
  const go = useRack((s) => s.go);
  const toggle = useRack((s) => s.toggle);
  const say = useRack((s) => s.say);
  const [url, setUrl] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!url.trim() || busy) return;
    setBusy(true);
    const answer = await fetchProduct(url.trim());
    setBusy(false);
    if ('error' in answer) {
      say(answer.error);
      return;
    }
    if (!useRack.getState().pieces.some((p) => p.key === pieceKey(answer.id, answer.colors[0].code))) toggle(store.key, answer, answer.colors[0].code);
    if (useRack.getState().pieces.some((p) => p.key === pieceKey(answer.id, answer.colors[0].code))) {
      setUrl('');
      say('Added');
    }
  };
  return (
    <section className="rk-screen" aria-labelledby="rk-link-title">
      <Back label="Stores" onClick={() => go('stores')} />
      <h1 id="rk-link-title" className="rk-h1" translate="no" data-catalog>
        {store.name}
      </h1>
      <form className="rk-link" onSubmit={(e) => void submit(e)}>
        <label htmlFor="rk-link-url" className="rk-label">
          Product link
        </label>
        <div className="rk-link-row">
          <input id="rk-link-url" className="rk-input" type="url" inputMode="url" autoComplete="off" placeholder="Paste a product link" value={url} onChange={(e) => setUrl(e.target.value)} required />
          <button type="submit" className="rk-btn rk-btn-ink rk-btn-small" disabled={busy} aria-busy={busy}>
            Add
          </button>
        </div>
      </form>
    </section>
  );
}

function Card({ store, item }: { store: Store; item: CatalogItem }) {
  const chosen = useRack((s) => s.colours[item.id]);
  const code = item.colors.some((c) => c.code === chosen) ? chosen : item.colors[0].code;
  const key = pieceKey(item.id, code);
  const on = useRack((s) => s.pieces.some((p) => p.key === key));
  const toggle = useRack((s) => s.toggle);
  const pickColour = useRack((s) => s.pickColour);
  const colour = colorLabel(item, code);
  const src = item.colors.find((c) => c.code === code)?.image ?? item.image;
  const triable = canTryOn(item);
  return (
    <li className="rk-card">
      <div className="rk-card-photo" data-on={on || undefined}>
        {src ? <img src={src} alt="" width={150} height={200} /> : null}
        {triable ? (
          <button type="button" className="rk-add" data-on={on || undefined} aria-label={`${on ? 'Take' : 'Add'} ${item.name}, ${colour} ${on ? 'off' : 'to'} the rack`} onClick={() => toggle(store.key, item, code)}>
            {on ? <Tick /> : <Plus />}
          </button>
        ) : (
          <span className="rk-notyet">Not yet</span>
        )}
      </div>
      <p className="rk-card-name" translate="no" data-catalog>
        {item.name}
      </p>
      <p className="rk-card-price" data-catalog>
        {formatPrice(item)}
      </p>
      {item.colors.length > 1 && (
        <div role="radiogroup" aria-label={`${item.name} colour`} className="rk-swatches" onKeyDown={onRadioKeys}>
          {item.colors.map((c, i) => (
            <button
              key={c.code}
              type="button"
              role="radio"
              aria-checked={c.code === code}
              tabIndex={rovingTab(c.code === code, i, true)}
              aria-label={colorLabel(item, c.code)}
              title={colorLabel(item, c.code)}
              className="rk-swatch"
              onClick={() => pickColour(item.id, c.code)}
            >
              <span style={{ background: c.hex }} />
            </button>
          ))}
        </div>
      )}
    </li>
  );
}

export function StoreGrid({ store, back = true }: { store: Store; back?: boolean }) {
  const shelf = useRack((s) => s.shelves[store.key]);
  const tab = useRack((s) => s.tab);
  const setTab = useRack((s) => s.setTab);
  const go = useRack((s) => s.go);
  useEffect(() => {
    void loadShelf(store);
  }, [store]);
  const items = useMemo(() => (shelf?.kind === 'ready' ? shelf.items : []), [shelf]);
  const tabs = tabsFor(items);
  const shown = tab === 'all' || !tabs.some(([t]) => t === tab) ? items : items.filter((i) => i.shape === tab);
  const current = tabs.some(([t]) => t === tab) ? tab : 'all';
  return (
    <section className="rk-screen rk-screen-wide" aria-labelledby="rk-store-title">
      {back && <Back label="Stores" onClick={() => go('stores')} />}
      <h1 id="rk-store-title" className="rk-h1" translate="no" data-catalog>
        {store.name}
      </h1>
      {shelf?.kind === 'error' && (
        <div className="rk-down" role="alert">
          <p>{`${store.name} didn't answer. Try again.`}</p>
          <button
            type="button"
            className="rk-btn rk-btn-outline rk-btn-small"
            onClick={() => void loadShelf(store, fetch, true)}
          >
            Try again
          </button>
        </div>
      )}
      {tabs.length > 0 && (
        <div role="tablist" aria-label="Kind" className="rk-tabs">
          {tabs.map(([t, label]) => (
            <button key={t} type="button" role="tab" id={`rk-tab-${t}`} aria-selected={t === current} aria-controls="rk-grid" tabIndex={t === current ? 0 : -1} className="rk-tab" onClick={() => setTab(t)}>
              {label}
            </button>
          ))}
        </div>
      )}
      <div id="rk-grid" {...(tabs.length > 0 ? { role: 'tabpanel', 'aria-labelledby': `rk-tab-${current}` } : {})}>
        <ul className="rk-grid" aria-busy={shelf?.kind !== 'ready'}>
          {shown.map((item) => (
            <Card key={item.id} store={store} item={item} />
          ))}
        </ul>
      </div>
    </section>
  );
}
