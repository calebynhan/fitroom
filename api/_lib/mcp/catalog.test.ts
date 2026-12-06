import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CatalogItem, Shape } from '../uniqlo';
import { browseNotCovered, noCatalogueMessage, notCoveredMessage, resolveProduct, searchCatalog, setCatalogForTest, setCataloguesForTest } from './catalog';
import { parseBody } from './sizing';

vi.mock('../productLookup', () => ({
  getProduct: async (id: string) =>
    id === 'E999999-000'
      ? { ok: false, status: 422, body: { error: 'Pocketable Parka (Jackets) is not supported yet. Try a T-shirt, sweater or pants.', code: 'unsupported' } }
      : id === 'E479000-000'
        ? { ok: true, complete: true, item: { id, name: 'Barrel Jeans', slot: 'bottom', shape: 'pants', gender: 'women', colors: [], sizes: [], sizeChart: null } }
        : { ok: false, status: 404, body: { error: `No UNIQLO product ${id}.`, code: 'not_found' } },
}));

afterEach(() => {
  vi.restoreAllMocks();
  setCatalogForTest(null);
  setCataloguesForTest(null);
});

describe('what FitRoom does not cover', () => {
  it('flags outerwear and kids\' items, sends women\'s pieces, shirts, dresses, shorts, skirts and tanks to their link, not T-shirts or plain "shirts"', () => {
    for (const t of ['puffer jacket', 'swim shorts', 'hoodie', 'down vest', 'Ultra Light Down']) expect(notCoveredMessage(t), t).toContain("can't size that item yet");
    for (const t of ['oxford shirt', 'overshirt', 'flannel', 'button-down', 'dress', 'tank top', 'linen shorts', 'midi skirt', 'blouse']) {
      expect(notCoveredMessage(t), t).toContain('To size that piece, paste the product link (UNIQLO, Banana Republic,');
    }
    expect(notCoveredMessage("women's jeans")).toContain("For a women's piece, paste the product link (UNIQLO, Banana Republic,");
    expect(notCoveredMessage("women's jeans")).toContain('sizing: "women"');
    expect(notCoveredMessage('midi skirt')).toContain('or pick one with find_clothes');
    expect(notCoveredMessage('kids tee')).toContain("kids' sizing isn't covered");
    expect(notCoveredMessage("men's dress pants")).toBeNull();
    for (const t of ['crew neck t-shirt', 'black shirts', 'sweatshirt', 'chinos', 'milano sweater']) expect(notCoveredMessage(t), t).toBeNull();
  });

  it('adds "don\'t guess" to an unsupported product link, keeping the lookup\'s own words', async () => {
    const r = await resolveProduct('https://www.uniqlo.com/us/en/products/E999999-000/00');
    expect(r).toMatchObject({ ok: false, notCovered: true });
    expect(!r.ok && r.message).toBe(
      "Pocketable Parka (Jackets) is not supported yet. Try a T-shirt, sweater or pants. FitRoom sizes men's and women's T-shirts, tanks, sweaters, sweatshirts, shirts, dresses, pants (jeans, chinos, trousers), shorts and skirts from a product link (UNIQLO, Banana Republic, Gap, Old Navy, Athleta, Brandy Melville, Quince and Nike), and UNIQLO men's tees, sweaters and pants by name; don't guess a size.",
    );
  });

  it("sizes an item UNIQLO sizes for women with women's estimates unless the shopper says otherwise", async () => {
    const r = await resolveProduct('https://www.uniqlo.com/us/en/products/E479000-000/00');
    expect(r).toMatchObject({ ok: true, item: { id: 'E479000-000', gender: 'women' } });
    if (!r.ok) return;
    const unsaid = parseBody({ height: 165, weight: 58, units: 'metric' }, r.item);
    expect(unsaid).toMatchObject({ ok: true, sizing: 'women', sizingSaid: false });
    expect(parseBody({ height: 165, weight: 58, units: 'metric', sizing: 'men' }, r.item)).toMatchObject({ ok: true, sizing: 'men', sizingSaid: true });
  });
});

const SLOTS: Record<Shape, 'top' | 'bottom'> = { tee: 'top', sweater: 'top', tank: 'top', shirt: 'top', dress: 'top', pants: 'bottom', shorts: 'bottom', skirt: 'bottom' };

function piece(id: string, shape: Shape, name: string, opts: { brand?: string; gender?: 'men' | 'women' | 'unisex'; colors?: string[]; price?: number } = {}): CatalogItem {
  return {
    id,
    name,
    price: opts.price ?? 30,
    salePrice: null,
    slot: SLOTS[shape],
    shape,
    fabric: 'jersey',
    fit: 'regular',
    url: `https://shop.example/${id}`,
    image: `https://shop.example/${id}.jpg`,
    colors: (opts.colors ?? ['Black']).map((name, i) => ({ code: String(i), name, hex: '#111111', swatch: '' })),
    sizes: ['S', 'M'],
    sizeChart: null,
    ...(opts.brand ? { brand: opts.brand } : {}),
    ...(opts.gender ? { gender: opts.gender } : {}),
  } as CatalogItem;
}

function useCatalogues(): void {
  setCatalogForTest([piece('E1-000', 'tee', 'Crew Neck T-Shirt', { colors: ['Navy', 'Black'] }), piece('E2-000', 'pants', 'Slim Chino Pants', { colors: ['Beige'] })]);
  const br = { brand: 'Banana Republic' };
  const on = { brand: 'Old Navy' };
  setCataloguesForTest([
    {
      brand: 'Banana Republic',
      items: [
        piece('br:1', 'tee', 'Refined Baby T-Shirt', { ...br, gender: 'women' }),
        piece('br:2', 'dress', 'Linen Maxi Dress', { ...br, gender: 'women' }),
        piece('br:3', 'shorts', 'High-Rise 3" Linen Short', { ...br, gender: 'women', price: 25 }),
        piece('br:4', 'shorts', 'Linen Drawstring Short', { ...br, gender: 'men' }),
        piece('br:5', 'tee', 'Luxury-Touch T-Shirt', { ...br, gender: 'men' }),
      ],
    },
    {
      brand: 'Old Navy',
      items: [
        piece('on:1', 'shirt', 'Slim Fit Dress Shirt', { ...on, gender: 'men', colors: ['Bright White'] }),
        piece('on:2', 'dress', 'Strappy Mini Shift Dress', { ...on, gender: 'women', colors: ['Navy Gingham'] }),
        piece('on:3', 'tee', 'Vintage Crew-Neck T-Shirt', { ...on, gender: 'unisex', colors: ['Black Jack'] }),
        piece('on:4', 'skirt', 'Pleated Mini Skirt', { ...on, gender: 'women' }),
      ],
    },
    { brand: 'Brandy Melville', items: [piece('brandy:amara-top', 'tank', 'Amara Tank', { brand: 'Brandy Melville', gender: 'women' })] },
  ]);
}

const ids = (r: ReturnType<typeof searchCatalog>) => r.hits.map((h) => h.item.id);

describe('find_clothes over the brand catalogues', () => {
  it('mixes the brands by their own order when nothing narrows it, one of each before the second of any', () => {
    useCatalogues();
    expect(ids(searchCatalog({ kind: 'tee' }))).toEqual(['E1-000', 'br:1', 'br:5', 'on:3']);
    expect(ids(searchCatalog({ kind: 'tee', limit: 2 }))).toEqual(['E1-000', 'br:1']);
  });

  it('reads a brand and a gender from the words, and a garment named in them ranks first', () => {
    useCatalogues();
    const dresses = searchCatalog({ query: 'Old Navy dresses' });
    expect(dresses).toMatchObject({ brand: 'Old Navy', gender: null });
    expect(ids(dresses)).toEqual(['on:2', 'on:1']);
    const shorts = searchCatalog({ query: "women's linen shorts" });
    expect(shorts.gender).toBe('women');
    expect(ids(shorts)[0]).toBe('br:3');
    expect(ids(shorts)).not.toContain('br:4');
    expect(ids(searchCatalog({ query: "men's tee" }))).toEqual(['E1-000', 'br:5', 'on:3']);
    expect(ids(searchCatalog({ query: 'black UNIQLO t-shirts' }))).toEqual(['E1-000']);
    expect(ids(searchCatalog({ query: 'brandy tank' }))).toEqual(['brandy:amara-top']);
  });

  it('takes brand and gender as arguments; a colour word is never a brand', () => {
    useCatalogues();
    expect(ids(searchCatalog({ brand: 'banana republic', gender: 'men' }))).toEqual(['br:4', 'br:5']);
    expect(ids(searchCatalog({ brand: 'Brandy' }))).toEqual(['brandy:amara-top']);
    const navy = searchCatalog({ query: 'navy tee' });
    expect(navy.brand).toBeNull();
    expect(navy.hits[0]).toMatchObject({ item: { id: 'E1-000' }, colorCode: '0' });
    expect(ids(searchCatalog({ kind: 'top', gender: 'women' }))).toEqual(['br:1', 'on:3', 'brandy:amara-top']);
    expect(ids(searchCatalog({ kind: 'bottom', gender: 'women', maxPrice: 26 }))).toEqual(['br:3']);
  });

  it('says when a brand has no catalogue, whether FitRoom reads its links or not', () => {
    useCatalogues();
    expect(searchCatalog({ query: 'nike tees' })).toMatchObject({ hits: [], noCatalogue: 'Nike' });
    expect(searchCatalog({ brand: 'Zara<script>' })).toMatchObject({ hits: [], noCatalogue: 'Zarascript' });
    expect(noCatalogueMessage('Nike')).toBe(
      "FitRoom has no Nike catalogue to browse: it lists UNIQLO, Banana Republic, Old Navy and Brandy Melville. To size a Nike piece, paste its product link into recommend_size (it says when the page has no size chart FitRoom can read); don't guess a size.",
    );
    expect(noCatalogueMessage('Zara')).toContain("FitRoom has no Zara catalogue and doesn't read Zara's product pages.");
  });

  it("browses women's pieces, dresses, skirts and tanks; still refuses what FitRoom can't size", () => {
    for (const t of ["women's crew neck", 'dress', 'tank top', 'midi skirt', 'oxford shirt']) expect(browseNotCovered(t), t).toBeNull();
    expect(browseNotCovered('puffer jacket')).toContain("can't size that item yet");
    expect(browseNotCovered('kids tee')).toContain("kids' sizing isn't covered");
  });
});
