export interface Balance {
  freeUsed: number;
  credits: number;
}

export interface AccountView {
  billing: boolean;
  googleClientId: string | null;
  freeLooks: number;
  pack: { looks: number; price: string } | null;
  user: AccountUser | null;
}

export interface AccountUser {
  email: string;
  exempt: boolean;
  freeUsed: number;
  credits: number;
  left: number | null;
}

export type BillingCode = 'signin' | 'payment' | 'unavailable';
