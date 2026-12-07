export const BILLING = { freeLooks: 8, pack: { looks: 20, price: '$4.99' }, email: 'shopper@example.test' };

export async function mockBilling(context) {
  const state = { freeUsed: 0, credits: 0, out: false, looks: new Set(), charges: 0, refused: 0, refunds: 0 };
  const view = () => {
    const free = state.out ? 0 : Math.max(0, BILLING.freeLooks - state.freeUsed);
    return {
      billing: true,
      googleClientId: 'verify.apps.googleusercontent.com',
      freeLooks: BILLING.freeLooks,
      pack: BILLING.pack,
      user: { email: BILLING.email, exempt: false, freeUsed: state.out ? BILLING.freeLooks : state.freeUsed, credits: state.credits, left: free + state.credits },
    };
  };
  await context.route('**/api/account', (route) => route.fulfill({ json: view() }));
  await context.route('**/api/credits', async (route) => {
    const { action, look } = route.request().postDataJSON() ?? {};
    if (action === 'refund') {
      if (state.looks.delete(look)) {
        state.refunds += 1;
        state.freeUsed = Math.max(0, state.freeUsed - 1);
      }
      return route.fulfill({ json: { ok: true, charged: false, account: view() } });
    }
    if (state.looks.has(look)) return route.fulfill({ json: { ok: true, charged: false, account: view() } });
    if (state.out || view().user.left <= 0) {
      state.refused += 1;
      return route.fulfill({ status: 402, json: { error: `You've used your ${BILLING.freeLooks} free try-ons.`, code: 'payment', account: view() } });
    }
    state.looks.add(look);
    state.charges += 1;
    state.freeUsed += 1;
    return route.fulfill({ json: { ok: true, charged: true, account: view() } });
  });
  return state;
}
