import { useEffect, type ReactNode } from 'react';
import { loadAccount } from '../account/store';
import { useLooks } from '../state/looks';
import { useApp } from '../state/store';
import { useLeaveWarning, useWakeLock, useWide } from './hooks';
import { Cross, Hanger } from './Icons';
import { phaseOf } from './line';
import { useRack, type RackView } from './rack';
import { startRunner } from './runner';
import { LinkStore, StoreGrid, StoresList } from './Shop';
import { loadStores } from './stores';
import { useLineClock, Wall } from './Wall';
import { RackList, TryOnBar, YouPanel } from './You';
import { roughly } from './time';
import './rack.css';

function TopBar() {
  const run = useRack((s) => s.run);
  const n = useRack((s) => s.pieces.length);
  const go = useRack((s) => s.go);
  const clock = useLineClock(run);
  const phase = run ? phaseOf(run) : null;
  return (
    <header className="rk-top">
      <button type="button" className="rk-wordmark" translate="no" onClick={() => go('stores')}>
        FitRoom
      </button>
      {!run && (
        <button type="button" className="rk-pill" aria-label={`Rack, ${n} ${n === 1 ? 'piece' : 'pieces'}`} onClick={() => go('rack')}>
          <Hanger />
          {n}
        </button>
      )}
      {phase === 'running' && (
        <button type="button" className="rk-pill rk-pill-ink" onClick={() => go('wall')}>
          {clock.nowN}/{clock.total} · {roughly(clock.left)}
        </button>
      )}
      {run && phase !== 'running' && (
        <button type="button" className="rk-pill" onClick={() => go('wall')}>
          On you
        </button>
      )}
      {phase === 'running' && (
        <div className="rk-top-progress" aria-hidden="true">
          <div style={{ width: `${clock.pct}%` }} />
        </div>
      )}
    </header>
  );
}

function Toast() {
  const toast = useRack((s) => s.toast);
  const say = useRack((s) => s.say);
  useEffect(() => {
    if (!toast) return undefined;
    const id = setTimeout(() => say(''), 5000);
    return () => clearTimeout(id);
  }, [toast, say]);
  return (
    <div className="rk-toast-slot" role="status">
      {toast && (
        <div className="rk-toast">
          <span>{toast}</span>
          <button type="button" className="rk-icon" aria-label="Close" onClick={() => say('')}>
            <Cross />
          </button>
        </div>
      )}
    </div>
  );
}

function Shelves({ view, back }: { view: RackView; back: boolean }) {
  const stores = useRack((s) => s.stores);
  const store = useRack((s) => s.store);
  if (view === 'stores' || !store) return <StoresList stores={stores} />;
  return store.file ? <StoreGrid store={store} back={back} /> : <LinkStore store={store} />;
}

function Phone({ view }: { view: RackView }) {
  let screen: ReactNode;
  let bar: ReactNode = null;
  if (view === 'rack') {
    screen = (
      <div className="rk-screen">
        <RackList level="h1" back />
      </div>
    );
    bar = <TryOnBar />;
  } else if (view === 'you') {
    screen = (
      <div className="rk-screen">
        <YouPanel level="h1" back />
      </div>
    );
    bar = <TryOnBar />;
  } else if (view === 'wall') {
    screen = <Wall />;
  } else {
    screen = <Shelves view={view} back />;
    if (view !== 'stores') bar = <TryOnBar short />;
  }
  return (
    <main className="rk-main">
      <div className="rk-scroll">{screen}</div>
      {bar}
      <Toast />
    </main>
  );
}

function Desk({ view }: { view: RackView }) {
  const onWall = view === 'wall' || view === 'piece' || view === 'kept';
  return (
    <div className="rk-desk">
      <main className="rk-main rk-desk-main">
        <div className="rk-scroll">{onWall ? <Wall /> : <Shelves view={view} back={false} />}</div>
        <Toast />
      </main>
      {!onWall && (
        <aside className="rk-aside" aria-label="Your fitting room">
          <div className="rk-aside-scroll">
            <RackList level="h2" back={false} />
            <YouPanel level="h2" back={false} />
          </div>
          <TryOnBar />
        </aside>
      )}
    </div>
  );
}

export default function RackApp() {
  const wide = useWide();
  const view = useRack((s) => s.view);
  const run = useRack((s) => s.run);
  const setStores = useRack((s) => s.setStores);
  const photo = useApp((s) => s.photos.front);
  const looks = useLooks((s) => s.looks);
  useEffect(() => {
    startRunner();
    void loadStores().then(setStores);
    void loadAccount();
  }, [setStores]);
  const phase = run ? phaseOf(run) : 'none';
  useWakeLock(phase === 'running');
  useLeaveWarning(Boolean(photo) || Object.keys(looks).length > 0);
  return (
    <div className="rk-app" data-view={view} data-run={phase} data-wide={wide ? 'true' : 'false'}>
      <TopBar />
      {wide ? <Desk view={view} /> : <Phone view={view} />}
    </div>
  );
}
