import { afterEach, describe, expect, it, vi } from 'vitest';
import { notCoveredMessage, resolveProduct } from './catalog';

vi.mock('../productLookup', () => ({
  getProduct: async (id: string) =>
    id === 'E999999-000'
      ? { ok: false, status: 422, body: { error: 'Pocketable Parka (Jackets) is not supported yet. Try a T-shirt, sweater or pants.', code: 'unsupported' } }
      : { ok: false, status: 404, body: { error: `No UNIQLO product ${id}.`, code: 'not_found' } },
}));

afterEach(() => vi.restoreAllMocks());

describe('what FitRoom does not cover', () => {
  it('flags outerwear, button-ups, shorts and kids\' items, sends women\'s pieces to their link, not T-shirts or plain "shirts"', () => {
    for (const t of ['puffer jacket', 'oxford shirt', 'flannel', 'button-down', 'swim shorts', 'hoodie', 'down vest', 'dress', 'tank top']) expect(notCoveredMessage(t), t).not.toBeNull();
    expect(notCoveredMessage("women's jeans")).toContain("For a women's piece, paste the product link (UNIQLO, Banana Republic,");
    expect(notCoveredMessage("women's jeans")).toContain('sizing: "women"');
    expect(notCoveredMessage('kids tee')).toContain("kids' sizing isn't covered");
    expect(notCoveredMessage("men's dress pants")).toBeNull();
    for (const t of ['crew neck t-shirt', 'black shirts', 'sweatshirt', 'chinos', 'milano sweater']) expect(notCoveredMessage(t), t).toBeNull();
  });

  it('adds "don\'t guess" to an unsupported product link, keeping the lookup\'s own words', async () => {
    const r = await resolveProduct('https://www.uniqlo.com/us/en/products/E999999-000/00');
    expect(r).toMatchObject({ ok: false, notCovered: true });
    expect(!r.ok && r.message).toBe(
      "Pocketable Parka (Jackets) is not supported yet. Try a T-shirt, sweater or pants. FitRoom sizes men's and women's T-shirts, sweaters, sweatshirts and pants (jeans, chinos, trousers): UNIQLO's by name or link, and Banana Republic, Gap, Old Navy, Athleta, Brandy Melville, Quince and Nike from a product link; don't guess a size.",
    );
  });
});
