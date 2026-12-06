import { trackAccount } from '../analytics';
import { chargeLook, refundLook } from './api';
import { useAccount } from './store';

const admitted = new Set<string>();

export function forgetAdmitted(): void {
  admitted.clear();
}

export { lookId } from './lookId';

export interface Ticket {
  look: string;
  charged: boolean;
}

export function billingOff(): boolean {
  return useAccount.getState().view?.billing === false;
}

export async function admit(look: string, fetcher?: typeof fetch): Promise<Ticket | null> {
  const store = useAccount.getState();
  const view = store.view;
  if (billingOff() || admitted.has(look)) return { look, charged: false };
  if (view?.billing && !view.user) {
    store.openDialog({ kind: 'signin' });
    trackAccount('paywall', 'signin');
    return null;
  }
  const answer = await chargeLook(look, fetcher);
  const latest = answer.ok ? answer.data.account : answer.account;
  if (latest) store.setView(latest);
  if (answer.ok) {
    admitted.add(look);
    return { look, charged: answer.data.charged };
  }
  if (answer.code === 'signin') {
    store.openDialog({ kind: 'signin' });
    trackAccount('paywall', 'signin');
  } else if (answer.code === 'payment') {
    store.openDialog({ kind: 'buy' });
    trackAccount('paywall', 'buy');
  } else if (!useAccount.getState().view?.billing && (answer.status === 0 || answer.status === 404)) {
    console.warn('[account] billing unknown and the server is unreachable: trying on anyway');
    return { look, charged: false };
  } else {
    store.openDialog({ kind: 'error', message: answer.error });
  }
  return null;
}

export async function release(ticket: Ticket, fetcher?: typeof fetch): Promise<void> {
  admitted.delete(ticket.look);
  if (!ticket.charged) return;
  const answer = await refundLook(ticket.look, fetcher);
  if (answer.ok && answer.data.account) useAccount.getState().setView(answer.data.account);
}

useAccount.subscribe((state, prev) => {
  if (state.view?.user?.email !== prev.view?.user?.email) admitted.clear();
});
