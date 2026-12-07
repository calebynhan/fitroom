import { useEffect } from 'react';
import { handleCheckoutReturn } from './checkout';
import { loadAccount } from './store';

const ACCOUNT_REFRESH_MS = 60_000;

export function useAccountLoader(): void {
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
