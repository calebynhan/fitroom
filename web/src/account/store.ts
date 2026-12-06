import { create } from 'zustand';
import type { AccountUser, AccountView } from '@api/accountTypes';
import { trackAccount } from '../analytics';
import { getAccount, signInWith, signOutNow } from './api';

export type DialogKind = 'signin' | 'buy' | 'waiting' | 'thanks' | 'cancelled' | 'error';

export interface AccountDialog {
  kind: DialogKind;
  message?: string;
  added?: number;
  returnTab?: boolean;
  photosLost?: boolean;
}

interface AccountStore {
  view: AccountView | null;
  dialog: AccountDialog | null;
  pending: boolean;
  setView: (view: AccountView) => void;
  openDialog: (dialog: AccountDialog) => void;
  closeDialog: () => void;
  setPending: (pending: boolean) => void;
}

export const useAccount = create<AccountStore>()((set) => ({
  view: null,
  dialog: null,
  pending: false,
  setView: (view) => set({ view }),
  openDialog: (dialog) => set({ dialog }),
  closeDialog: () => set({ dialog: null }),
  setPending: (pending) => set({ pending }),
}));

export async function loadAccount(fetcher?: typeof fetch): Promise<AccountView | null> {
  const answer = await getAccount(fetcher);
  const view = answer.ok ? answer.data : answer.account;
  if (view) useAccount.getState().setView(view);
  return view ?? null;
}

export async function signIn(credential: string): Promise<void> {
  const store = useAccount.getState();
  store.setPending(true);
  const answer = await signInWith(credential);
  store.setPending(false);
  if (!answer.ok) {
    store.openDialog({ kind: 'signin', message: answer.error });
    return;
  }
  store.setView(answer.data);
  trackAccount('signin');
  if (useAccount.getState().dialog?.kind === 'signin') store.closeDialog();
}

export async function signOut(): Promise<void> {
  const store = useAccount.getState();
  store.setPending(true);
  const answer = await signOutNow();
  store.setPending(false);
  if (answer.ok) store.setView(answer.data);
  window.google?.accounts.id.disableAutoSelect();
}

export function tryOns(n: number): string {
  return `${n} ${n === 1 ? 'try-on' : 'try-ons'}`;
}

export function freeLine(freeLooks: number): string {
  if (freeLooks <= 0) return '';
  return freeLooks === 1 ? 'Your first try-on is free.' : `Your first ${freeLooks} try-ons are free.`;
}

export function usedUpLine(freeLooks: number): string {
  if (freeLooks <= 0) return 'Try-ons';
  return freeLooks === 1 ? "You've used your free try-on" : `You've used your ${freeLooks} free try-ons`;
}

export function leftText(user: AccountUser, freeLooks: number, short = false): string {
  if (user.left === null) return short ? 'Unlimited' : 'Unlimited try-ons';
  const n = user.left;
  if (user.credits > 0) return short ? `${n} left` : `${tryOns(n)} left`;
  if (short) return `${n} free left`;
  if (n === 0) return freeLooks === 1 ? 'Free try-on used' : `All ${freeLooks} free try-ons used`;
  return `${n} of ${freeLooks} free ${freeLooks === 1 ? 'try-on' : 'try-ons'} left`;
}
