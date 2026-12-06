import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { create } from 'zustand';
import { fitPrefs, sizingBody, sizingOf } from '../body/profile';
import {
  asOf,
  cardPhoto,
  colourCount,
  DEPARTMENT_LABEL,
  loadBrandIndex,
  loadBrandItems,
  SHAPE_LABEL,
  shelf,
  sizeLine,
  type Department,
} from '../catalog/brands';
import { formatMoney, type BrandCatalogEntry, type CatalogItem, type Shape } from '../catalog/types';
import { useApp } from '../state/store';
import { onRadioKeys, rovingTab } from './radioKeys';

interface Browse {
  open: boolean;
  key: string | null;
  department: Department | null;
  shape: Shape | null;
  worn: { id: string; name: string; brand: string } | null;
}

const useBrowse = create<Browse>(() => ({ open: false, key: null, department: null, shape: null, worn: null }));

const openBrand = (key: string) => useBrowse.setState({ open: true, key, worn: null });
const closeScreen = () => useBrowse.setState({ open: false });

const FOCUSABLE = 'button:not(:disabled):not([tabindex="-1"]), a[href]';

function trapFocus(e: KeyboardEvent, dialog: HTMLElement | null): void {
  const items = Array.from(dialog?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? []);
  if (items.length === 0) return;
  const first = items[0];
  const last = items[items.length - 1];
  const inside = dialog?.contains(document.activeElement);
  if (e.shiftKey && (document.activeElement === first || !inside)) {
    e.preventDefault();
    last.focus();
  } else if (!e.shiftKey && (document.activeElement === last || !inside)) {
    e.preventDefault();
    first.focus();
  }
}

function Chips<T extends string>({ label, options, value, onChange, className }: { label: string; options: { id: T; text: string; count?: number }[]; value: T | null; onChange: (id: T) => void; className: string }) {
  const anyChecked = options.some((o) => o.id === value);
  return (
    <div className={`chip-row ${className}`} role="radiogroup" aria-label={label} onKeyDown={onRadioKeys}>
      {options.map((o, i) => (
        <button key={o.id} type="button" role="radio" aria-checked={o.id === value} tabIndex={rovingTab(o.id === value, i, anyChecked)} className={`chip ${o.id === value ? 'active' : ''}`} onClick={() => onChange(o.id)}>
          {o.text}
          {o.count !== undefined && <span className="chip-count"> {o.count}</span>}
        </button>
      ))}
    </div>
  );
}

function PiecePhoto({ item }: { item: CatalogItem }) {
  const src = cardPhoto(item);
  const [failed, setFailed] = useState<string | null>(null);
  return <span className="piece-photo">{src && failed !== src ? <img src={src} alt="" width={300} height={400} loading="lazy" decoding="async" onError={() => setFailed(src)} /> : <span className="piece-photo-none">No photo</span>}</span>;
}

function Piece({ item, worn, onWear }: { item: CatalogItem; worn: boolean; onWear: (item: CatalogItem) => void }) {
  const profile = useApp((s) => s.profile);
  const line = sizeLine(item, sizingBody(profile), fitPrefs(profile)[item.slot]);
  return (
    <button type="button" className={`piece ${worn ? 'worn' : ''}`} onClick={() => onWear(item)}>
      <PiecePhoto item={item} />
      {worn && <span className="piece-worn">Wearing</span>}
      <span className="piece-name" translate="no">
        {item.name}
      </span>
      <span className="piece-price">
        {item.salePrice !== null ? (
          <>
            <span className="sr-only">Was </span>
            <s>{formatMoney(item.price)}</s>
            <span className="sr-only">, now</span> <span className="piece-sale">{formatMoney(item.salePrice)}</span>
          </>
        ) : (
          formatMoney(item.price)
        )}
      </span>
      <span className="piece-meta">{colourCount(item)}</span>
      {line && <span className={`piece-size ${line.tone}`}>{line.text}</span>}
    </button>
  );
}

type Loaded = { file: string; items: CatalogItem[] } | { file: string; error: true };

function useBrandItems(entry: BrandCatalogEntry): { items: CatalogItem[] | null; failed: boolean; retry: () => void } {
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let live = true;
    loadBrandItems(entry)
      .then((items) => live && setLoaded({ file: entry.file, items }))
      .catch((err: unknown) => {
        console.warn('[brands] could not load', entry.file, err);
        if (live) setLoaded({ file: entry.file, error: true });
      });
    return () => {
      live = false;
    };
  }, [entry, attempt]);
  const current = loaded?.file === entry.file ? loaded : null;
  return { items: current && 'items' in current ? current.items : null, failed: !!current && 'error' in current, retry: () => setAttempt((n) => n + 1) };
}

function Screen({ brands }: { brands: BrandCatalogEntry[] }) {
  const browse = useBrowse();
  const profile = useApp((s) => s.profile);
  const outfit = useApp((s) => s.outfit);
  const addItem = useApp((s) => s.addItem);
  const wear = useApp((s) => s.wear);
  const dialogRef = useRef<HTMLDivElement>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const entry = brands.find((b) => b.key === browse.key) ?? brands[0];
  const { items, failed, retry } = useBrandItems(entry);
  const view = items ? shelf(items, browse, sizingOf(profile)) : null;
  const wornIds = new Set([outfit.top?.itemId, outfit.bottom?.itemId].filter(Boolean));
  const date = asOf(entry.generatedAt);
  const hasBody = !!sizingBody(profile);

  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    const root = document.getElementById('root');
    root?.setAttribute('inert', '');
    titleRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Tab') trapFocus(e, dialogRef.current);
      if (e.key === 'Escape') closeScreen();
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      root?.removeAttribute('inert');
      if (opener?.isConnected) opener.focus();
    };
  }, []);

  useEffect(() => {
    const active = dialogRef.current?.querySelector<HTMLElement>('.brand-tabs .chip.active');
    const row = active?.parentElement;
    if (active && row && row.scrollWidth > row.clientWidth) row.scrollLeft = active.offsetLeft - row.offsetLeft - (row.clientWidth - active.offsetWidth) / 2;
  }, [entry.key]);

  const onWear = (item: CatalogItem) => {
    addItem(item);
    wear(item);
    useBrowse.setState({ open: false, worn: { id: item.id, name: item.name, brand: entry.brand } });
  };

  return createPortal(
    <div className="dialog-backdrop brand-backdrop" onClick={closeScreen}>
      <div ref={dialogRef} className="brand-screen" role="dialog" aria-modal="true" aria-labelledby="brand-screen-title" onClick={(e) => e.stopPropagation()}>
        <div className="brand-screen-head">
          <p className="eyebrow">Choose a brand</p>
          <button type="button" className="btn btn-outline" onClick={closeScreen}>
            Close
          </button>
        </div>
        <Chips label="Brand" className="brand-tabs" options={brands.map((b) => ({ id: b.key, text: b.brand }))} value={entry.key} onChange={(key) => useBrowse.setState({ key })} />
        <h2 className="brand-screen-title" id="brand-screen-title" ref={titleRef} tabIndex={-1}>
          {entry.brand}
        </h2>
        {view && (
          <div className="brand-filters">
            {view.departments.length > 1 ? (
              <Chips label="Department" className="department-tabs" options={view.departments.map((d) => ({ id: d, text: DEPARTMENT_LABEL[d] }))} value={view.department} onChange={(department) => useBrowse.setState({ department })} />
            ) : (
              view.department && <p className="note">{DEPARTMENT_LABEL[view.department]} only</p>
            )}
            {view.department && (
              <Chips label="Garment" className="shape-tabs" options={view.shapes.map((s) => ({ id: s.shape, text: SHAPE_LABEL[s.shape], count: s.count }))} value={view.shape} onChange={(shape) => useBrowse.setState({ shape })} />
            )}
          </div>
        )}
        {!view && !failed && (
          <p className="msg" aria-live="polite">
            Loading {entry.brand}…
          </p>
        )}
        {failed && (
          <p className="msg error" role="alert">
            Couldn’t load {entry.brand}’s pieces. Check your connection and{' '}
            <button type="button" className="link-btn" onClick={retry}>
              try again
            </button>
            .
          </p>
        )}
        {view && !hasBody && <p className="note">Add your height and weight to see your size on every piece.</p>}
        {view && view.department && view.shape && (
          <ul className="brand-grid" aria-label={`${entry.brand}, ${DEPARTMENT_LABEL[view.department]} ${SHAPE_LABEL[view.shape].toLowerCase()}`}>
            {view.pieces.map((item) => (
              <li key={item.id}>
                <Piece item={item} worn={wornIds.has(item.id)} onWear={onWear} />
              </li>
            ))}
          </ul>
        )}
        {view && (
          <p className="note fine">
            Tap a piece to wear it. Sizes come from {entry.brand}’s own size charts{date ? `; prices and colours as of ${date}, so check the product page for today’s` : ''}.
          </p>
        )}
      </div>
    </div>,
    document.body,
  );
}

export function BrandRow() {
  const [brands, setBrands] = useState<BrandCatalogEntry[] | null>(null);
  const open = useBrowse((s) => s.open);
  const worn = useBrowse((s) => s.worn);
  const stillWorn = useApp((s) => !!worn && (s.outfit.top?.itemId === worn.id || s.outfit.bottom?.itemId === worn.id));
  useEffect(() => {
    let live = true;
    loadBrandIndex()
      .then((list) => live && setBrands(list))
      .catch((err: unknown) => console.warn('[brands] no brand index', err));
    return () => {
      live = false;
    };
  }, []);
  if (!brands || brands.length === 0) return null;
  return (
    <div className="brand-row">
      <p className="brand-row-label" id="brand-row-label">
        Choose a brand
      </p>
      <ul className="brand-chips" aria-labelledby="brand-row-label">
        {brands.map((b) => (
          <li key={b.key}>
            <button type="button" className="brand-chip" onClick={() => openBrand(b.key)}>
              {b.brand}
            </button>
          </li>
        ))}
      </ul>
      <p className="msg" aria-live="polite">
        {worn && stillWorn ? `Now wearing ${worn.name} from ${worn.brand}` : ''}
      </p>
      {open && <Screen brands={brands} />}
    </div>
  );
}
