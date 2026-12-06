import { useEffect, useState } from 'react';
import { loadStores, type Store } from './stores';
import './rack.css';

function Chevron() {
  return (
    <svg width="16" height="16" viewBox="0 0 20 20" aria-hidden="true">
      <path d="M7 4 L13 10 L7 16" fill="none" stroke="currentColor" strokeWidth="1.25" />
    </svg>
  );
}

function Back({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button type="button" className="rk-back" data-back onClick={onClick}>
      <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
        <path d="M10 3 L5 8 L10 13" fill="none" stroke="currentColor" strokeWidth="1.25" />
      </svg>
      {label}
    </button>
  );
}

function Stores({ stores, onOpen }: { stores: Store[] | null; onOpen: (s: Store) => void }) {
  return (
    <section className="rk-screen" aria-labelledby="rk-stores-title">
      <h1 id="rk-stores-title" className="rk-h1">Pick a store</h1>
      <ul className="rk-stores" aria-busy={stores === null}>
        {(stores ?? []).map((s) => (
          <li key={s.key}>
            <button type="button" className="rk-store" onClick={() => onOpen(s)}>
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

function StoreScreen({ store, onBack }: { store: Store; onBack: () => void }) {
  return (
    <section className="rk-screen" aria-labelledby="rk-store-title">
      <Back label="Stores" onClick={onBack} />
      <h1 id="rk-store-title" className="rk-h1" translate="no" data-catalog>
        {store.name}
      </h1>
    </section>
  );
}

export default function RackApp() {
  const [stores, setStores] = useState<Store[] | null>(null);
  const [store, setStore] = useState<Store | null>(null);
  useEffect(() => {
    void loadStores().then(setStores);
  }, []);
  return (
    <div className="rk-app" data-view={store ? (store.file ? 'store' : 'links') : 'stores'}>
      <header className="rk-top">
        <button type="button" className="rk-wordmark" translate="no" onClick={() => setStore(null)}>
          FitRoom
        </button>
      </header>
      <main className="rk-main">{store ? <StoreScreen store={store} onBack={() => setStore(null)} /> : <Stores stores={stores} onOpen={setStore} />}</main>
    </div>
  );
}
