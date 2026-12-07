import { useEffect } from 'react';
import { startCheckout } from '../account/checkout';
import { useAccount } from '../account/store';
import { useApp } from '../state/store';
import { useLooks, type Look } from '../state/looks';
import { useNow } from './hooks';
import { Plus } from './Icons';
import { cardState, lineKeys, phaseOf, type Line } from './line';
import { entryName, entryOf, entrySizes, EntryPhoto, KeepButton, openLabel, type Entry } from './Piece';
import { packLabel, PAYWALL_TITLE } from './pay';
import { pieceImage, useRack } from './rack';
import { lineLeft, PIECE_S, roughly, secondsLeft } from './time';

export function workingSince(look: Look | undefined): { startedAt: number; status: string } | null {
  const view = look?.views.front;
  return view?.kind === 'working' ? { startedAt: view.startedAt, status: view.status ?? '' } : null;
}

export function useLineClock(run: Line | null): { left: number; nowN: number; total: number; pct: number; elapsed: number | null } {
  const pieces = useRack((s) => s.pieces);
  const looks = useRack((s) => s.looks);
  const curLook = useLooks((s) => (run?.cur && looks[run.cur] ? s.looks[looks[run.cur]] : undefined));
  const now = useNow(Boolean(run?.cur));
  const keys = run ? lineKeys(run).filter((k) => entryOf(k, pieces) !== null) : [];
  const since = workingSince(curLook);
  const elapsed = run?.cur ? (since ? now - since.startedAt : 0) : null;
  const total = keys.length;
  const finished = run ? run.fin.filter((k) => keys.includes(k)).length : 0;
  const share = elapsed === null ? 0 : Math.min(0.95, elapsed / 1000 / PIECE_S);
  return {
    left: run ? lineLeft(elapsed, run.line.length) : 0,
    nowN: Math.min(total, finished + 1),
    total,
    pct: total ? Math.round((100 * (finished + share)) / total) : 0,
    elapsed,
  };
}

function curText(status: string, elapsed: number | null, first: boolean): string {
  if (/in line/.test(status)) return 'Waiting for a GPU';
  if (first && (/^Waiting/.test(status) || (elapsed ?? 0) > PIECE_S * 1000)) return 'Starting';
  return `${secondsLeft(elapsed ?? 0)} s`;
}

function WallCard({ entry, run, index, elapsed }: { entry: Entry; run: Line; index: number; elapsed: number | null }) {
  const key = entry.key;
  const state = cardState(run, key);
  const lookKey = useRack((s) => s.looks[key]);
  const error = useRack((s) => s.errors[key]);
  const look = useLooks((s) => (lookKey ? s.looks[lookKey] : undefined));
  const profile = useApp((s) => s.profile);
  const next = useRack((s) => s.next);
  const retry = useRack((s) => s.retry);
  const openPiece = useRack((s) => s.openPiece);
  const curStatus = workingSince(look)?.status ?? '';
  const sized = entry.parts.some((p) => p.item.sizeChart);
  const src = pieceImage(entry.parts[0]);
  const garment = src ? <img className="rk-garment" src={src} alt="" width={150} height={200} /> : null;
  const inLine = run.line.indexOf(key);
  const errorId = `rk-error-${index}`;
  let body;
  if (state === 'done' && look) {
    body = (
      <div className="rk-tile rk-tile-done">
        <button type="button" className="rk-open" aria-label={openLabel(entry)} onClick={() => openPiece(key)}>
          <EntryPhoto look={look} entry={entry} />
        </button>
        <span className="rk-size" data-catalog>
          {sized ? entrySizes(entry, profile) : 'No size chart'}
        </span>
        <KeepButton entryKey={key} small />
        {run.last === key && run.cur !== null && <span className="rk-new">New</span>}
      </div>
    );
  } else if (state === 'cur') {
    const share = Math.min(0.95, (elapsed ?? 0) / 1000 / PIECE_S);
    body = (
      <div className="rk-tile rk-tile-cur">
        {garment}
        <div className="rk-progress">
          <div className="rk-progress-track" role="progressbar" aria-label={`Trying on ${entryName(entry)}`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(share * 100)}>
            <div style={{ width: `${share * 100}%` }} />
          </div>
          <span>{curText(curStatus, elapsed, run.first === key)}</span>
        </div>
      </div>
    );
  } else if (state === 'queued') {
    body = (
      <div className="rk-tile rk-tile-wait">
        {garment}
        <span>{`in ${roughly(lineLeft(elapsed, inLine))}`}</span>
        {inLine > 0 && (
          <button type="button" className="rk-btn rk-btn-outline rk-btn-tiny" onClick={() => next(key)}>
            Next
          </button>
        )}
      </div>
    );
  } else if (state === 'failed') {
    body = (
      <div className="rk-tile rk-tile-wait">
        {garment}
        <span title={error || undefined}>Didn't work</span>
        {error && (
          <span id={errorId} className="sr-only">
            {error}
          </span>
        )}
        <button type="button" className="rk-btn rk-btn-outline rk-btn-tiny" aria-describedby={error ? errorId : undefined} onClick={() => retry(key)}>
          Retry
        </button>
      </div>
    );
  } else {
    body = (
      <div className="rk-tile rk-tile-wait">
        {garment}
        <span>Not tried</span>
      </div>
    );
  }
  return (
    <li className="rk-wall-card" data-card={key} data-name={entryName(entry)} data-state={state === 'done' && !look ? 'cur' : state}>
      {body}
      <p className="rk-card-name" translate="no" data-catalog>
        {entryName(entry)}
      </p>
    </li>
  );
}

export function Wall() {
  const run = useRack((s) => s.run);
  const pieces = useRack((s) => s.pieces);
  const stop = useRack((s) => s.stop);
  const resume = useRack((s) => s.resume);
  const go = useRack((s) => s.go);
  const store = useRack((s) => s.store);
  const paywall = useRack((s) => s.paywall);
  const account = useAccount((s) => s.view);
  const pending = useAccount((s) => s.pending);
  const openDialog = useAccount((s) => s.openDialog);
  const clock = useLineClock(run);
  useEffect(() => {
    if (paywall) document.getElementById('rk-wall-title')?.scrollIntoView({ block: 'nearest' });
  }, [paywall]);
  if (!run) return null;
  const phase = phaseOf(run);
  const entries = lineKeys(run)
    .map((k) => entryOf(k, pieces))
    .filter((e): e is Entry => e !== null);
  const shown = new Set(entries.map((e) => e.key));
  return (
    <section className="rk-screen rk-screen-wide" aria-labelledby="rk-wall-title">
      <div className="rk-wall-head">
        <div>
          {phase === 'running' && (
            <>
              <h1 id="rk-wall-title" className="rk-h1 rk-tabular">
                {clock.nowN} of {clock.total}
              </h1>
              <p className="rk-meta">{roughly(clock.left)} left</p>
            </>
          )}
          {phase === 'stopped' && (
            <>
              <h1 id="rk-wall-title" className="rk-h1">
                {paywall ? PAYWALL_TITLE[paywall] : 'Stopped'}
              </h1>
              <p className="rk-meta">
                {paywall === 'signin' && account?.freeLooks
                  ? `${account.freeLooks} free try-ons`
                  : paywall === 'buy' && !account?.pack
                    ? "More aren't on sale yet"
                    : `${run.line.filter((k) => shown.has(k)).length} not tried`}
              </p>
            </>
          )}
          {phase === 'done' && (
            <>
              <h1 id="rk-wall-title" className="rk-h1 rk-tabular">
                {entries.length - run.failed.filter((k) => shown.has(k)).length} on you
              </h1>
              <p className="rk-meta">Tap one for its size</p>
            </>
          )}
        </div>
        <div className="rk-wall-actions">
          {phase === 'running' && (
            <button type="button" className="rk-btn rk-btn-outline rk-btn-small" onClick={stop}>
              Stop
            </button>
          )}
          {phase === 'stopped' && !paywall && (
            <button type="button" className="rk-btn rk-btn-ink rk-btn-small" onClick={resume}>
              Resume
            </button>
          )}
          {phase === 'stopped' && paywall === 'signin' && (
            <button type="button" className="rk-btn rk-btn-ink rk-btn-small" onClick={() => openDialog({ kind: 'signin' })}>
              Sign in
            </button>
          )}
          {phase === 'stopped' && paywall === 'buy' && packLabel(account) && (
            <button type="button" className="rk-btn rk-btn-ink rk-btn-small" disabled={pending} onClick={() => void startCheckout()}>
              {packLabel(account)}
            </button>
          )}
          <button type="button" className="rk-btn rk-btn-outline rk-btn-small rk-btn-square" aria-label="Add pieces" onClick={() => go(store ? (store.file ? 'store' : 'links') : 'stores')}>
            <Plus />
          </button>
        </div>
      </div>
      <ul className="rk-grid rk-wall">
        {entries.map((e, i) => (
          <WallCard key={e.key} entry={e} run={run} index={i} elapsed={clock.elapsed} />
        ))}
      </ul>
    </section>
  );
}
