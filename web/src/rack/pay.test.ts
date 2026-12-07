import { describe, expect, it } from 'vitest';
import type { AccountView } from '@api/accountTypes';
import { canGoOn, freeLineFor, needOf, packLabel } from './pay';

const base: AccountView = { billing: true, googleClientId: 'cid', freeLooks: 8, pack: { looks: 20, price: '$4.99' }, user: null };
const user = (freeUsed: number, credits: number, left: number | null = Math.max(0, 8 - freeUsed) + credits) => ({ ...base, user: { email: 'a@b.c', exempt: left === null, freeUsed, credits, left } });

describe('the free line under Try on', () => {
  it('says what the rack uses, in the design words', () => {
    expect(freeLineFor(user(0, 0), 6)).toBe('Uses 6 of your 8 free try-ons');
    expect(freeLineFor(user(5, 0), 3)).toBe('Uses 3 of your 3 free try-ons');
    expect(freeLineFor(user(0, 20), 10)).toBe('Uses your 8 free try-ons + 2 from a pack');
    expect(freeLineFor(user(8, 20), 3)).toBe('Uses 3 of your 20 try-ons');
    expect(freeLineFor(user(7, 0), 1)).toBe('Uses 1 of your 1 free try-on');
  });

  it('says when there are not enough, or none', () => {
    expect(freeLineFor(user(6, 0), 3)).toBe('Enough try-ons for 2 of 3');
    expect(freeLineFor(user(8, 0), 3)).toBe('No try-ons left');
  });

  it('asks a signed-out shopper to sign in, and says nothing when try-ons are free or unlimited', () => {
    expect(freeLineFor(base, 3)).toBe('Sign in for 8 free try-ons');
    expect(freeLineFor({ ...base, billing: false }, 3)).toBe('');
    expect(freeLineFor(null, 3)).toBe('');
    expect(freeLineFor(user(0, 0, null), 3)).toBe('');
    expect(freeLineFor(user(0, 0), 0)).toBe('');
  });
});

describe('the paywall', () => {
  it('reads only the sign-in and buy dialogs as a paywall', () => {
    expect(needOf('signin')).toBe('signin');
    expect(needOf('buy')).toBe('buy');
    expect(needOf('waiting')).toBeNull();
    expect(needOf(undefined)).toBeNull();
  });

  it('names the pack, and goes on once the account can pay for a try-on', () => {
    expect(packLabel(base)).toBe('20 for $4.99');
    expect(packLabel({ ...base, pack: null })).toBeNull();
    expect(canGoOn(base, 'signin')).toBe(false);
    expect(canGoOn(user(8, 0), 'signin')).toBe(true);
    expect(canGoOn(user(8, 0), 'buy')).toBe(false);
    expect(canGoOn(user(8, 20), 'buy')).toBe(true);
    expect(canGoOn(user(8, 0, null), 'buy')).toBe(true);
    expect(canGoOn({ ...base, billing: false }, 'buy')).toBe(true);
  });
});
