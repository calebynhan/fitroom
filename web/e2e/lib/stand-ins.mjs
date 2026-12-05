// Drawn stand-ins for UNIQLO's product photos in verify's offline fixtures: the repo is public, so it carries no copies
// of UNIQLO's photos. A stand-in is the item's shape (tee, sweater, pants) in the colourway's catalog colour on a plain
// backdrop, laid flat and starting below the top 15% like UNIQLO's garment-only shots, so tryon/garment.ts reads it as
// a flat-lay and tryon/frame.ts finds the garment on its backdrop. The drawing itself happens in verify's helper
// browser (image-tools.browser.js drawStandIn).

/** 3:4 like UNIQLO's photos (1500x2000), at half the size: flat shapes need no more. */
export const STAND_IN_SIZE = { width: 750, height: 1000 };
/** Neutral light grey, like UNIQLO's garment-only backdrop. */
export const STAND_IN_BACKDROP = '#efefef';
/** Colour for an item or colourway that isn't in catalog.json (a pasted link). */
const UNKNOWN_HEX = '#8a8a8a';

// .../imagesgoods/<num>/item/goods_<code>_<num>_3x4.jpg, .../usgoods_<code>_<num>_3x4.jpg, .../chip/goods_<code>_<num>_chip.jpg
const PHOTO = /\/imagesgoods\/(\d+)\/(item|chip)\/(?:us)?goods_([A-Za-z0-9]+)_(\d+)_/;

/**
 * What to draw for a UNIQLO image URL: { kind: 'garment' | 'chip', shape, hex, label, width, height }, or null when the
 * URL isn't a product photo or swatch (nothing to draw; the caller reports it).
 */
export function standInSpec(upstream, catalog) {
  const match = PHOTO.exec(new URL(upstream).pathname);
  if (!match) return null;
  const [, num, folder, code] = match;
  const item = catalog.items.find((i) => i.id === `E${num}-000`);
  const color = item?.colors.find((c) => c.code === code);
  const hex = /^#[0-9a-f]{6}$/i.test(color?.hex ?? '') ? color.hex : UNKNOWN_HEX;
  const label = item ? `${item.name}, ${color?.name ?? `colour ${code}`}` : `item ${num}, colour ${code}`;
  if (folder === 'chip') return { kind: 'chip', shape: null, hex, label, width: 120, height: 120 };
  return { kind: 'garment', shape: item?.shape ?? 'tee', hex, label, ...STAND_IN_SIZE };
}
