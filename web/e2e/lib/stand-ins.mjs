export const STAND_IN_SIZE = { width: 750, height: 1000 };
export const STAND_IN_BACKDROP = '#efefef';
const UNKNOWN_HEX = '#8a8a8a';

const PHOTO = /\/imagesgoods\/(\d+)\/(item|chip)\/(?:us)?goods_([A-Za-z0-9]+)_(\d+)_/;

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
