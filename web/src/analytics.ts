// Vercel Web Analytics: anonymous page views, no cookies. Plus custom events: the outcome of each try-on photo, so
// failure rates (quota, busy, timeouts) are known (quality audit Phase 4), and the steps of paid try-ons (sign-in,
// paywall, checkout, paid). Never photos, names, emails, measurements or URLs with an outfit in them. Custom events need a Vercel Pro plan; on Hobby they are dropped and only page views count.
import { inject, track } from '@vercel/analytics';
import { SpaceError } from './tryon/space';

export function startAnalytics(): void {
  if (!import.meta.env.PROD) return;
  inject({
    framework: 'vite',
    // count the page, not the query (a shared outfit) or the hash
    beforeSend: (event) => ({ ...event, url: event.url.replace(/[?#].*$/, '') }),
  });
}

export type TryOnOutcome = 'ok' | 'partial' | 'quota' | 'busy' | 'timeout' | 'unreachable' | 'cancelled' | 'photo' | 'error';

/** The outcome bucket of a try-on failure (by the shopper-facing messages in tryon/space.ts and tryon/shoot.ts). */
export function outcomeOf(err: SpaceError): TryOnOutcome {
  if (err.quota) return 'quota';
  if (err.cancelled) return 'cancelled';
  if (/taking too long/i.test(err.message)) return 'timeout';
  if (/busy right now/i.test(err.message)) return 'busy';
  if (/waking up or unreachable|check your connection|product photo/i.test(err.message)) return 'unreachable';
  if (/couldn't read your photo|didn't work for this photo/i.test(err.message)) return 'photo';
  return 'error';
}

/** One event per photo attempted: `outcome`, why a partial one stopped, which view, garments, passes reused, seconds. */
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
    // analytics must never break a try-on
  }
}

/**
 * One event per hem lock worked out (tryon/hemShown.ts): moved (and by how many cm, rounded; whether the sleeves were
 * moved too; how far the sides moved, to 0.5 cm) or left as the model drew it, and why (tucked, hands, no hem, too far, ...). How often it can't read a hem
 * is the open question of the feature.
 */
export function trackHemLock(outcome: 'moved' | 'skipped', reason?: string, cm?: number, sleeves?: boolean, widthCm?: number): void {
  if (!import.meta.env.PROD) return;
  try {
    track('hemlock', { outcome, reason, cm: cm === undefined ? undefined : Math.round(cm), sleeves, width: widthCm === undefined ? undefined : Math.round(widthCm * 2) / 2 });
  } catch {
    // analytics must never break the photo
  }
}

export type AccountStep = 'signin' | 'paywall' | 'checkout' | 'paid';

/** One event per paid try-on step; `reason` says which paywall (sign in or buy). Never the email. */
export function trackAccount(step: AccountStep, reason?: string): void {
  if (!import.meta.env.PROD) return;
  try {
    track('account', { step, reason });
  } catch {
    // analytics must never break a purchase
  }
}
