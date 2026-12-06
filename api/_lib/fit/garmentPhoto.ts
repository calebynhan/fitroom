export function garmentOnlyUrl(url: string): string | null {
  const m = url.match(/^(.*\/UQ\/ST3\/)us(\/imagesgoods\/\d+\/item\/)usgoods_([A-Za-z0-9]+_\d+_3x4\.jpg)$/);
  return m ? `${m[1]}WesternCommon${m[2]}goods_${m[3]}` : null;
}
