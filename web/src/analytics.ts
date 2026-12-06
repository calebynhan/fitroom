import { inject, track } from '@vercel/analytics';
import { SpaceError } from './tryon/space';

export function startAnalytics(): void {
  if (!import.meta.env.PROD) return;
  inject({
    framework: 'vite',
    beforeSend: (event) => ({ ...event, url: event.url.replace(/[?#].*$/, '') }),
  });
}

export type TryOnOutcome = 'ok' | 'partial' | 'quota' | 'busy' | 'timeout' | 'unreachable' | 'cancelled' | 'photo' | 'error';

export function outcomeOf(err: SpaceError): TryOnOutcome {
  if (err.quota) return 'quota';
  if (err.cancelled) return 'cancelled';
  if (/taking too long/i.test(err.message)) return 'timeout';
  if (/busy right now/i.test(err.message)) return 'busy';
  if (/waking up or unreachable|check your connection|product photo/i.test(err.message)) return 'unreachable';
  if (/couldn't read your photo|didn't work for this photo/i.test(err.message)) return 'photo';
  return 'error';
}

export function trackTryOn(
  outcome: TryOnOutcome,
  view: string,
  garments: number,
  startedAt: number,
  reason?: TryOnOutcome,
  reused = 0,
): void {
  if (!import.meta.env.PROD) return;
  try {
    track('tryon', { outcome, reason, view, garments, reused, seconds: Math.round((Date.now() - startedAt) / 1000) });
  } catch {
  }
}

export function trackHemLock(outcome: 'moved' | 'skipped', reason?: string, cm?: number, sleeves?: boolean, widthCm?: number): void {
  if (!import.meta.env.PROD) return;
  try {
    track('hemlock', { outcome, reason, cm: cm === undefined ? undefined : Math.round(cm), sleeves, width: widthCm === undefined ? undefined : Math.round(widthCm * 2) / 2 });
  } catch {
  }
}

export type AccountStep = 'signin' | 'paywall' | 'checkout' | 'paid';

export function trackAccount(step: AccountStep, reason?: string): void {
  if (!import.meta.env.PROD) return;
  try {
    track('account', { step, reason });
  } catch {
  }
}
