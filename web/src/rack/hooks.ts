import { useEffect, useState } from 'react';
import { fitPrefs, sizingBody, type Profile } from '../body/profile';
import type { CatalogItem } from '../catalog/types';
import { formatSize, preferredSize } from '../fit/sizing';

export const WIDE = '(min-width: 900px)';

export function useWide(): boolean {
  const query = typeof window !== 'undefined' && window.matchMedia ? window.matchMedia(WIDE) : null;
  const [wide, setWide] = useState(query?.matches ?? false);
  useEffect(() => {
    if (!query) return undefined;
    const change = () => setWide(query.matches);
    query.addEventListener('change', change);
    return () => query.removeEventListener('change', change);
  }, [query]);
  return wide;
}

export function useNow(ticking: boolean, ms = 1000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!ticking) return undefined;
    const id = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(id);
  }, [ticking, ms]);
  return ticking ? now : Date.now();
}

interface Sentinel {
  release: () => Promise<void>;
}

export function useWakeLock(on: boolean): void {
  useEffect(() => {
    const nav = typeof navigator !== 'undefined' ? (navigator as Navigator & { wakeLock?: { request: (type: 'screen') => Promise<Sentinel> } }) : null;
    if (!on || !nav?.wakeLock) return undefined;
    let lock: Sentinel | null = null;
    let live = true;
    const take = () => {
      if (document.visibilityState !== 'visible' || lock) return;
      nav.wakeLock!.request('screen').then(
        (l) => {
          if (live) lock = l;
          else void l.release();
        },
        () => undefined,
      );
    };
    const onVisible = () => {
      if (document.visibilityState === 'visible') {
        lock = null;
        take();
      }
    };
    take();
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      live = false;
      document.removeEventListener('visibilitychange', onVisible);
      void lock?.release().catch(() => undefined);
    };
  }, [on]);
}

export function useLeaveWarning(on: boolean): void {
  useEffect(() => {
    if (!on) return undefined;
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [on]);
}

export type LikelySize = { kind: 'size'; size: string } | { kind: 'none' } | null;

export function likelySize(item: CatalogItem, profile: Profile): LikelySize {
  const body = sizingBody(profile);
  if (!body) return null;
  if (!item.sizeChart) return { kind: 'none' };
  const size = preferredSize(item, body, fitPrefs(profile)[item.slot]);
  return size ? { kind: 'size', size: formatSize(size) } : { kind: 'none' };
}
