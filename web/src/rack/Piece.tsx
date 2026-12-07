import { brandColorUrl } from '@api/brands/hosts';
import { useMemo, useRef, useState } from 'react';
import { fitPrefs, sizingBody, type Profile } from '../body/profile';
import { formatMoney, isOnePiece, type CatalogItem } from '../catalog/types';
import { fitCard, type FitCell } from '../fit/fitCard';
import { chartSizes, formatSize, preferredSize, sizeAdvice, sizePair } from '../fit/sizing';
import { useLooks, type Look } from '../state/looks';
import { useApp } from '../state/store';
import { hemlineCaption, lockedParts, LOCKED_SHAPES, useHemAt, useShown } from '../tryon/hemShown';
import { extensionOf } from '../ui/download';
import { onRadioKeys, rovingTab } from '../ui/radioKeys';
import { Cross, Heart, Out, Save } from './Icons';
import { doneKeys, isLook, partsOf } from './line';
import { rackUrl } from './link';
import { pieceColour, pieceImage, slotPieces, useRack, type Piece } from './rack';
import { Back } from './Shop';

export interface Entry {
  key: string;
  parts: Piece[];
  top: Piece | null;
  bottom: Piece | null;
  look: boolean;
}

export function entryOf(key: string, pieces: Piece[]): Entry | null {
  const keys = partsOf(key);
  const slots = slotPieces(keys, pieces);
  if (!slots) return null;
  const parts = [slots.top, slots.bottom].filter((p): p is Piece => p !== null);
  return { key, parts, top: slots.top, bottom: slots.bottom, look: keys.length > 1 };
}

export function sizeOf(piece: Piece, profile: Profile): string | null {
  if (piece.size) return piece.size;
  const body = sizingBody(profile);
  if (!body || !piece.item.sizeChart) return null;
  return preferredSize(piece.item, body, fitPrefs(profile)[piece.item.slot]);
}

export function entryName(e: Entry): string {
  return e.look ? e.parts.map((p) => p.item.name.split(' ').slice(0, 2).join(' ')).join(' + ') : e.parts[0].item.name;
}

export function openLabel(e: Entry): string {
  return `Open ${e.look ? 'the look' : e.parts[0].item.name}`;
}

export function entrySizes(e: Entry, profile: Profile): string {
  return e.parts
    .map((p) => sizeOf(p, profile))
    .map((z) => (z ? formatSize(z) : '–'))
    .join(' · ');
}

export function buyUrl(item: CatalogItem, code: string): string {
  return item.brand ? brandColorUrl(item.id, item.url, code) : `${item.url}?colorDisplayCode=${encodeURIComponent(code)}`;
}

const priceOf = (item: CatalogItem): number => item.salePrice ?? item.price;
const cap = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);
const fileName = (name: string, image: string): string => `fitroom-${name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')}.${extensionOf(image)}`;

export function useEntryLook(key: string | null): Look | undefined {
  const lookKey = useRack((s) => (key ? s.looks[key] : undefined));
  return useLooks((s) => (lookKey ? s.looks[lookKey] : undefined));
}

export function useDone(): string[] {
  const run = useRack((s) => s.run);
  const pieces = useRack((s) => s.pieces);
  return useMemo(() => doneKeys(run).filter((k) => entryOf(k, pieces) !== null), [run, pieces]);
}

export function useEntryShot(look: Look, entry: Entry): { image: string | null; caption: string } {
  const profile = useApp((s) => s.profile);
  const topSize = entry.top ? sizeOf(entry.top, profile) : null;
  const locked = entry.top && LOCKED_SHAPES.has(entry.top.item.shape) ? topSize : null;
  const at = useHemAt(look, locked);
  const shown = useShown(look, 'front');
  const moved = at && at !== 'pending' && 'image' in at ? at : null;
  const image = moved?.image ?? shown?.image ?? null;
  let caption = '';
  const width = moved !== null && (moved.widthCm !== null || moved.shoulderCm !== null);
  if (moved && topSize && (moved.hem || moved.sleeves || width)) {
    caption = `${cap(lockedParts({ hem: moved.hem, sleeves: moved.sleeves, width }))} at ${formatSize(topSize)}`;
  } else if (shown?.hemline) caption = cap(hemlineCaption(shown.hemline, formatSize));
  return { image, caption };
}

export function EntryPhoto({ look, entry, onImage }: { look: Look; entry: Entry; onImage?: (image: string | null) => void }) {
  const { image } = useEntryShot(look, entry);
  onImage?.(image);
  if (!image) return null;
  return <img src={image} alt={`You in the ${entryName(entry)}`} width={576} height={1024} />;
}

export function KeepButton({ entryKey, small }: { entryKey: string; small?: boolean }) {
  const on = useRack((s) => s.kept.includes(entryKey));
  const keep = useRack((s) => s.keep);
  return (
    <button type="button" className={small ? 'rk-heart rk-heart-small' : 'rk-heart'} aria-label={on ? 'Kept' : 'Keep'} aria-pressed={on} onClick={() => keep(entryKey)}>
      <Heart on={on} />
    </button>
  );
}

export function useOpenEntry(): { entry: Entry; look: Look } | null {
  const open = useRack((s) => s.open);
  const pieces = useRack((s) => s.pieces);
  const done = useDone();
  const look = useEntryLook(open);
  if (!open || !done.includes(open) || !look) return null;
  const entry = entryOf(open, pieces);
  return entry ? { entry, look } : null;
}

function cell(c: FitCell | undefined) {
  if (!c) return <td>–</td>;
  return (
    <td>
      {c.main}
      {c.sub && (
        <>
          <br />
          <span>{c.sub}</span>
        </>
      )}
    </td>
  );
}

const HIDDEN_ROWS = new Set(['Shoulders', 'Thigh']);

function SizeAndFit({ piece }: { piece: Piece }) {
  const profile = useApp((s) => s.profile);
  const setSize = useRack((s) => s.setSize);
  const go = useRack((s) => s.go);
  const body = sizingBody(profile);
  const item = piece.item;
  const prefs = fitPrefs(profile)[item.slot];
  const advice = body && item.sizeChart ? sizeAdvice(item, body, prefs) : null;
  const pair = advice ? sizePair(piece.size, advice) : null;
  const card = body && pair ? fitCard(item, [pair.size, ...(pair.compare ? [pair.compare] : [])], body, profile.units, prefs) : null;
  const sizes = item.sizeChart ? chartSizes(item) : [];
  const shown = pair?.size ?? null;
  const sure = item.slot === 'top' ? profile.chestCm !== null : profile.waistCm !== null;
  const anyChecked = sizes.some((z) => z === shown);
  if (!advice) return <p className="rk-advice">No size chart</p>;
  return (
    <>
      <div className="rk-advice-row">
        <p className="rk-advice">
          {`${sure ? 'Your size:' : 'Likely'} ${formatSize(advice.size)}`}
        </p>
        {!sure && item.slot === 'top' && (
          <button type="button" className="rk-text" onClick={() => go('you')}>
            Add your {profile.sizing === 'women' ? 'bust' : 'chest'}
          </button>
        )}
      </div>
      {sizes.length > 0 && (
        <div className="rk-chips" role="radiogroup" aria-label="Size" onKeyDown={onRadioKeys}>
          {sizes.map((z, i) => (
            <button
              key={z}
              type="button"
              role="radio"
              aria-checked={z === shown}
              tabIndex={rovingTab(z === shown, i, anyChecked)}
              aria-label={`${formatSize(z)}${z === advice.size ? ', your size' : ''}`}
              className={z === advice.size ? 'rk-chip rk-chip-yours' : 'rk-chip'}
              onClick={() => setSize(piece.key, z)}
            >
              <span data-catalog>{formatSize(z)}</span>
            </button>
          ))}
        </div>
      )}
      {card && pair && (
        <table className="rk-fit">
          <thead>
            <tr>
              <th scope="col">
                <span className="sr-only">Fit</span>
              </th>
              <th scope="col" data-catalog>
                {formatSize(pair.size)}
              </th>
              {pair.compare && (
                <th scope="col" data-catalog>
                  {formatSize(pair.compare)}
                </th>
              )}
            </tr>
          </thead>
          <tbody>
            {card.rows
              .filter((r) => !HIDDEN_ROWS.has(r.label))
              .map((r) => (
                <tr key={r.label}>
                  <th scope="row">{r.label}</th>
                  {cell(r.cells[0])}
                  {pair.compare && cell(r.cells[1])}
                </tr>
              ))}
          </tbody>
        </table>
      )}
    </>
  );
}

function WearWith({ entry }: { entry: Entry }) {
  const done = useDone();
  const pieces = useRack((s) => s.pieces);
  const wearWith = useRack((s) => s.wearWith);
  const p = entry.parts[0];
  if (entry.look || isOnePiece(p.item)) return null;
  const others = done
    .filter((k) => !isLook(k))
    .map((k) => pieces.find((q) => q.key === k))
    .filter((q): q is Piece => Boolean(q) && q!.item.slot !== p.item.slot && !isOnePiece(q!.item));
  if (others.length === 0) return null;
  return (
    <div className="rk-wear">
      <p className="rk-label">{p.item.slot === 'top' ? 'Wear with' : 'Wear under'}</p>
      <div className="rk-strip">
        {others.map((q) => {
          const src = pieceImage(q);
          return (
            <button key={q.key} type="button" className="rk-thumb" aria-label={`Wear with ${q.item.name}, ${pieceColour(q)}`} onClick={() => wearWith(entry.key, q.key)}>
              {src && <img src={src} alt="" width={60} height={80} />}
            </button>
          );
        })}
      </div>
    </div>
  );
}

export function PieceView({ rail }: { rail: boolean }) {
  const open = useOpenEntry();
  const closePiece = useRack((s) => s.closePiece);
  if (!open) return null;
  return (
    <section className={rail ? 'rk-piece rk-piece-rail' : 'rk-screen rk-piece'} aria-labelledby="rk-piece-title">
      {rail ? (
        <div className="rk-rail-head" data-back>
          <button type="button" className="rk-icon" aria-label="Close" onClick={closePiece}>
            <Cross />
          </button>
        </div>
      ) : (
        <Back label="On you" onClick={closePiece} />
      )}
      <PieceBody entry={open.entry} look={open.look} level={rail ? 'h2' : 'h1'} />
    </section>
  );
}

function PieceBody({ entry, look, level }: { entry: Entry; look: Look; level: 'h1' | 'h2' }) {
  const Heading = level;
  const profile = useApp((s) => s.profile);
  const done = useDone();
  const compare = useRack((s) => s.compare);
  const remove = useRack((s) => s.remove);
  const { image, caption } = useEntryShot(look, entry);
  const p = entry.parts[0];
  const name = entry.look ? 'The look' : p.item.name;
  const sub = entry.look ? entry.parts.map((q) => q.item.name).join(' + ') : `${pieceColour(p)} · ${formatMoney(priceOf(p.item))}`;
  return (
    <>
      <div className="rk-piece-photo">
        {image && <img src={image} alt={`You in the ${entryName(entry)}`} width={576} height={1024} />}
        {image && (
          <a className="rk-heart rk-save" href={image} download={fileName(entryName(entry), image)} aria-label="Save photo">
            <Save />
          </a>
        )}
      </div>
      {caption && <p className="rk-caption">{caption}</p>}
      <div className="rk-piece-head">
        <div>
          <Heading id="rk-piece-title" className="rk-h2" translate="no" data-catalog>
            {name}
          </Heading>
          <p className="rk-meta" data-catalog>
            {sub}
          </p>
        </div>
        <KeepButton entryKey={entry.key} />
      </div>
      {!entry.look && <SizeAndFit piece={p} />}
      <div className="rk-buys">
        {entry.parts.map((q) => {
          const z = sizeOf(q, profile);
          return (
            <a key={q.key} className="rk-btn rk-btn-ink rk-btn-small" href={buyUrl(q.item, q.colorCode)} target="_blank" rel="noreferrer">
              {`Buy ${z ? formatSize(z) : ''} · ${formatMoney(priceOf(q.item))}`}
              <Out />
            </a>
          );
        })}
        {done.length > 1 && (
          <button type="button" className="rk-btn rk-btn-outline rk-btn-small" onClick={() => compare()}>
            Compare
          </button>
        )}
      </div>
      <WearWith entry={entry} />
      <button type="button" className="rk-text rk-remove" onClick={() => remove(entry.key)}>
        Remove
      </button>
    </>
  );
}

function CompareColumn({ entryKey }: { entryKey: string }) {
  const pieces = useRack((s) => s.pieces);
  const profile = useApp((s) => s.profile);
  const look = useEntryLook(entryKey);
  const entry = entryOf(entryKey, pieces);
  if (!entry || !look) return null;
  const p = entry.parts[0];
  const body = sizingBody(profile);
  const z = sizeOf(p, profile);
  const card = !entry.look && body && z ? fitCard(p.item, [z], body, profile.units, fitPrefs(profile)[p.item.slot]) : null;
  const row = card?.rows[0];
  return (
    <div className="rk-col">
      <div className="rk-tile rk-tile-done">
        <EntryPhoto look={look} entry={entry} />
        <KeepButton entryKey={entry.key} small />
      </div>
      <p className="rk-card-name" translate="no" data-catalog>
        {entry.look ? 'The look' : p.item.name}
      </p>
      <p className="rk-meta" data-catalog>
        {`${entrySizes(entry, profile)} · ${formatMoney(entry.parts.reduce((a, q) => a + priceOf(q.item), 0))}`}
      </p>
      {row?.cells[0] && <p className="rk-meta">{`${row.label} ${row.cells[0].main}`}</p>}
    </div>
  );
}

export function CompareView() {
  const open = useRack((s) => s.open);
  const other = useRack((s) => s.other);
  const pieces = useRack((s) => s.pieces);
  const go = useRack((s) => s.go);
  const compare = useRack((s) => s.compare);
  const done = useDone();
  if (!open || !other || !done.includes(open) || !done.includes(other)) return null;
  return (
    <section className="rk-screen rk-screen-wide" aria-labelledby="rk-compare-title">
      <Back label="Back" onClick={() => go('piece')} />
      <h1 id="rk-compare-title" className="sr-only">
        Compare
      </h1>
      <div className="rk-compare">
        <CompareColumn entryKey={open} />
        <CompareColumn entryKey={other} />
      </div>
      <div className="rk-wear">
        <p className="rk-label">Compare with</p>
        <div className="rk-strip">
          {done
            .filter((k) => k !== open)
            .map((k) => {
              const entry = entryOf(k, pieces);
              if (!entry) return null;
              const src = pieceImage(entry.parts[0]);
              return (
                <button key={k} type="button" className="rk-thumb" aria-label={`Compare with ${entry.look ? 'the look' : entry.parts[0].item.name}`} aria-pressed={k === other} onClick={() => compare(k)}>
                  {src && <img src={src} alt="" width={60} height={80} />}
                </button>
              );
            })}
        </div>
      </div>
    </section>
  );
}

function KeptRow({ entry, onImage }: { entry: Entry; onImage: (key: string, image: string | null) => void }) {
  const profile = useApp((s) => s.profile);
  const openPiece = useRack((s) => s.openPiece);
  const look = useEntryLook(entry.key);
  return (
    <li className="rk-row" data-kept={entry.key}>
      <button type="button" className="rk-row-photo rk-kept-photo" aria-label={`Open ${entry.parts.map((q) => q.item.name).join(' + ')}`} onClick={() => openPiece(entry.key)}>
        {look && <EntryPhoto look={look} entry={entry} onImage={(image) => onImage(entry.key, image)} />}
      </button>
      <div className="rk-row-text">
        <span className="rk-row-name" translate="no" data-catalog>
          {entry.parts.map((q) => q.item.name).join(' + ')}
        </span>
        {entry.parts.map((q) => {
          const z = sizeOf(q, profile);
          return (
            <span key={q.key} className="rk-kept-buy">
              <span className="rk-row-sub" data-catalog>{`${pieceColour(q)} · ${formatMoney(priceOf(q.item))}`}</span>
              <a className="rk-text" href={buyUrl(q.item, q.colorCode)} target="_blank" rel="noreferrer">
                {`Buy ${z ? formatSize(z) : ''}`}
                <Out />
              </a>
            </span>
          );
        })}
      </div>
    </li>
  );
}

async function shareLink(url: string): Promise<string> {
  if (typeof navigator.share === 'function' && window.matchMedia('(pointer: coarse)').matches) {
    try {
      await navigator.share({ title: 'FitRoom', url });
      return '';
    } catch (err: unknown) {
      if (err instanceof DOMException && err.name === 'AbortError') return '';
    }
  }
  try {
    await navigator.clipboard.writeText(url);
    return 'Link copied';
  } catch {
    window.prompt('Copy this link:', url);
    return '';
  }
}

export function KeptList({ level, back }: { level: 'h1' | 'h2'; back: boolean }) {
  const pieces = useRack((s) => s.pieces);
  const kept = useRack((s) => s.kept);
  const go = useRack((s) => s.go);
  const say = useRack((s) => s.say);
  const done = useDone();
  const images = useRef(new Map<string, string | null>());
  const [busy, setBusy] = useState(false);
  const entries = done.filter((k) => kept.includes(k)).map((k) => entryOf(k, pieces)!);
  const unique = [...new Map(entries.flatMap((e) => e.parts).map((p) => [p.key, p])).values()];
  const total = unique.reduce((a, p) => a + priceOf(p.item), 0);
  const Heading = level;
  const share = async () => {
    setBusy(true);
    say(await shareLink(rackUrl(unique, window.location.origin)));
    setBusy(false);
  };
  const saveAll = () => {
    const photos = entries.map((e) => ({ name: entryName(e), image: images.current.get(e.key) })).filter((x): x is { name: string; image: string } => Boolean(x.image));
    photos.forEach((x, i) => {
      window.setTimeout(() => {
        const a = document.createElement('a');
        a.href = x.image;
        a.download = fileName(x.name, x.image);
        a.click();
      }, i * 300);
    });
    say(`${photos.length} ${photos.length === 1 ? 'photo' : 'photos'} saved`);
  };
  return (
    <section className={back ? 'rk-screen' : 'rk-kept-rail'} aria-labelledby="rk-kept-title">
      {back && <Back label="On you" onClick={() => go('wall')} />}
      <div className="rk-section-head">
        <Heading id="rk-kept-title" className={level === 'h1' ? 'rk-h1' : 'rk-h2'}>
          Kept
        </Heading>
        <span className="rk-count">{entries.length}</span>
      </div>
      {entries.length === 0 ? (
        <p className="rk-meta">Tap ♡ on a photo to keep it.</p>
      ) : (
        <>
          <ul className="rk-rows">
            {entries.map((e) => (
              <KeptRow key={e.key} entry={e} onImage={(key, image) => images.current.set(key, image)} />
            ))}
          </ul>
          <p className="rk-total">
            <span>Total</span>
            <span data-catalog>{formatMoney(total)}</span>
          </p>
          <div className="rk-two">
            <button type="button" className="rk-btn rk-btn-outline rk-btn-small" disabled={busy} onClick={() => void share()}>
              Share
            </button>
            <button type="button" className="rk-btn rk-btn-ink rk-btn-small" onClick={saveAll}>
              Save photos
            </button>
          </div>
          <p className="rk-meta">Photos go when you close this tab.</p>
        </>
      )}
    </section>
  );
}

export function KeptBar() {
  const kept = useRack((s) => s.kept);
  const go = useRack((s) => s.go);
  const done = useDone();
  const n = done.filter((k) => kept.includes(k)).length;
  if (n === 0) return null;
  return (
    <div className="rk-bar">
      <button type="button" className="rk-btn rk-btn-outline" onClick={() => go('kept')}>
        {`Kept · ${n}`}
      </button>
    </div>
  );
}
