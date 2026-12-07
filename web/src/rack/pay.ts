import type { AccountView } from '@api/accountTypes';

export type Need = 'signin' | 'buy';

export const PAYWALL_TITLE: Record<Need, string> = { buy: 'No try-ons left', signin: 'Sign in' };

export const PAYWALL_TOAST: Record<Need, string> = { buy: 'No try-ons left', signin: 'Sign in to carry on' };

export function needOf(kind: string | undefined): Need | null {
  return kind === 'signin' || kind === 'buy' ? kind : null;
}

const tryOnWord = (n: number): string => (n === 1 ? 'try-on' : 'try-ons');

export function freeLineFor(view: AccountView | null, n: number): string {
  if (!view?.billing || n <= 0) return '';
  const user = view.user;
  if (!user) return view.freeLooks > 0 ? `Sign in for ${view.freeLooks} free ${tryOnWord(view.freeLooks)}` : 'Sign in to try on';
  if (user.left === null) return '';
  if (user.left === 0) return 'No try-ons left';
  if (n > user.left) return `Enough try-ons for ${user.left} of ${n}`;
  const free = Math.max(0, view.freeLooks - user.freeUsed);
  if (n <= free) return `Uses ${n} of your ${free} free ${tryOnWord(free)}`;
  if (free === 0) return `Uses ${n} of your ${user.left} ${tryOnWord(user.left)}`;
  return `Uses your ${free} free ${tryOnWord(free)} + ${n - free} from a pack`;
}

export function packLabel(view: AccountView | null): string | null {
  return view?.pack ? `${view.pack.looks} for ${view.pack.price}` : null;
}

export function canGoOn(view: AccountView | null, need: Need): boolean {
  if (view?.billing === false) return true;
  const user = view?.user;
  if (!user) return false;
  if (need === 'signin') return true;
  return user.left === null || user.left > 0;
}
