import type { CatalogItem } from '../../api/_lib/uniqlo.ts';

export function brItem(overrides: Partial<CatalogItem> = {}): CatalogItem {
  return {
    id: 'br:811426',
    name: 'Luxury-Touch T-Shirt',
    price: 50,
    salePrice: 40,
    slot: 'top',
    shape: 'tee',
    fabric: 'jersey',
    fit: 'regular',
    url: 'https://bananarepublic.gap.com/browse/product.do?pid=811426',
    image: 'https://bananarepublic.gap.com/webcontent/0060/356/962/cn60356962.jpg',
    colors: [
      {
        code: '811426012',
        name: 'Black',
        hex: '#1e1e1e',
        swatch: 'https://bananarepublic.gap.com/webcontent/1/s.jpg',
        image: 'https://bananarepublic.gap.com/webcontent/0060/356/962/cn60356962.jpg',
        alts: ['https://bananarepublic.gap.com/webcontent/1/a.png'],
      },
    ],
    sizes: ['S', 'M', 'L'],
    sizeChart: { S: { chestCm: 96 }, M: { chestCm: 101 }, L: { chestCm: 106 } },
    brand: 'Banana Republic',
    gender: 'men',
    ...overrides,
  };
}
