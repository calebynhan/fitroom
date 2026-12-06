import { describe, expect, it } from 'vitest';
import { sizedPhoto } from './hosts';

describe('sizedPhoto', () => {
  it("asks Gap Inc.'s image CDN for a width with imwidth, on every Gap Inc. site", () => {
    for (const origin of ['https://bananarepublic.gap.com', 'https://www.gap.com', 'https://oldnavy.gap.com', 'https://athleta.gap.com']) {
      expect(sizedPhoto(`${origin}/webcontent/0060/771/045/cn60771045.png`, 480)).toBe(`${origin}/webcontent/0060/771/045/cn60771045.png?imwidth=480`);
    }
  });

  it("asks Shopify's CDN for a width, keeping its version parameter", () => {
    expect(sizedPhoto('https://cdn.shopify.com/s/files/1/0455/9827/7796/files/MLA002.jpg?v=1796403327', 240)).toBe(
      'https://cdn.shopify.com/s/files/1/0455/9827/7796/files/MLA002.jpg?v=1796403327&width=240',
    );
    expect(sizedPhoto('https://cdn.shopify.com/s/files/1/x/dress.jpg?width=2000', 480)).toBe('https://cdn.shopify.com/s/files/1/x/dress.jpg?width=480');
  });

  it('leaves every other photo as it is', () => {
    for (const url of [
      'https://image.uniqlo.com/UQ/ST3/WesternCommon/imagesgoods/422992/item/goods_09_422992_3x4.jpg',
      'https://bananarepublic.gap.com/webcontent/0060/771/045/cn60771045.png?imwidth=920',
      'https://bananarepublic.gap.com/browse/product.do?pid=811426',
      'https://evil.example/webcontent/x.jpg',
      'http://bananarepublic.gap.com/webcontent/x.jpg',
      'data:image/png;base64,AAAA',
      'not a url',
    ]) {
      expect(sizedPhoto(url, 480)).toBe(url);
    }
    expect(sizedPhoto('https://www.gap.com/webcontent/x.jpg', 0)).toBe('https://www.gap.com/webcontent/x.jpg');
  });
});
