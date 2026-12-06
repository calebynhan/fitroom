import { useEffect, useState } from 'react';
import { handleCheckoutReturn } from './account/checkout';
import { loadAccount } from './account/store';
import { TRY_ON } from './look/engine';
import { parseCatalog } from './catalog/types';
import { loadOutfitFromUrl } from './outfit/load';
import { hasUnsavedPhotos, useLooks } from './state/looks';
import { useApp } from './state/store';
import { AboutSection } from './ui/AboutSection';
import { AccountDialog } from './ui/AccountDialog';
import { AccountSection } from './ui/AccountSection';
import { Header } from './ui/Header';
import { Lookbook } from './ui/Lookbook';
import { FitSection, MeasureSection } from './ui/MeasureSection';
import { OutfitSection } from './ui/OutfitSection';
import { PhotoSection } from './ui/PhotoSection';
import { SceneSection } from './ui/SceneSection';

const CATALOG_URL = '/catalog.json';

function useCatalogLoader(): string | null {
  const setCatalog = useApp((s) => s.setCatalog);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    fetch(CATALOG_URL)
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
      .then((data: unknown) => {
        const items = parseCatalog(data);
        if (items.length === 0) throw new Error('catalog is empty');
        setCatalog(items);
      })
      .catch((err: unknown) => {
        console.error('[catalog] failed to load', err);
        setError('Could not load the bestsellers. Paste a UNIQLO link instead.');
      })
      .finally(() => void loadOutfitFromUrl());
  }, [setCatalog]);
  return error;
}

const ACCOUNT_REFRESH_MS = 60_000;

function useAccountLoader(): void {
  useEffect(() => {
    let last = Date.now();
    void loadAccount().then(() => handleCheckoutReturn());
    const onVisible = () => {
      if (document.visibilityState !== 'visible' || Date.now() - last < ACCOUNT_REFRESH_MS) return;
      last = Date.now();
      void loadAccount();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, []);
}

function useLeaveWarning(): void {
  const unsaved = useLooks(hasUnsavedPhotos);
  useEffect(() => {
    if (!unsaved) return undefined;
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [unsaved]);
}

export function App() {
  const catalogError = useCatalogLoader();
  useAccountLoader();
  useLeaveWarning();
  return (
    <div className="app">
      <a className="skip-link" href="#you">
        Skip to your photos and measurements
      </a>
      <Header />
      <main className="stage">
        <section className="lookbook-pane" aria-label="Lookbook" tabIndex={0}>
          <Lookbook />
        </section>
        <aside className="rail" aria-label="Controls">
          <PhotoSection />
          <MeasureSection />
          <FitSection />
          <OutfitSection loadError={catalogError} />
          {!TRY_ON && <SceneSection />}
          <AccountSection />
          <AboutSection />
        </aside>
      </main>
      <AccountDialog />
    </div>
  );
}
