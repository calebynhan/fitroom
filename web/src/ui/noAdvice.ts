// What the size note says when there is no size advice: no body yet, or a chart FitRoom can't match a body to yet
// (a brand that measures only the garment, e.g. Brandy Melville's one size; one-size fit is M2 in
// docs/any-brand-roadmap.md). Never "add your height" to someone who has.
import type { SizingBody } from '@api/fit/profile';
import type { CatalogItem } from '../catalog/types';

export function noAdviceText(item: CatalogItem, body: SizingBody | null, withFit = false): string {
  if (!body) return withFit ? 'Add your height and weight to get your size and see how it fits.' : 'Add your height and weight to get your size.';
  const brand = item.brand ?? 'The brand';
  const sizes = Object.keys(item.sizeChart ?? {});
  const garment = sizes.length === 1 ? item.sizeChart![sizes[0]].garment : undefined;
  const yours = item.slot === 'top' ? body.chestCm : body.hipsCm;
  const theirs = item.slot === 'top' ? garment?.chestCm : (garment?.hipsCm ?? garment?.waistCm);
  const what = item.slot === 'top' ? 'chest' : garment?.hipsCm ? 'hips' : 'waist';
  if (theirs && yours) {
    const yourWhat = item.slot === 'top' ? 'chest' : 'hips';
    return `${brand} makes one size (${sizes[0]}), ${Math.round(theirs)} cm round the ${what}; your ${yourWhat} is about ${Math.round(yours)} cm. FitRoom can't size one-size pieces yet, so the photo shows it as photographed, not on your build.`;
  }
  return `${brand} gives no size chart FitRoom can match to you yet, so there's no size advice for this piece.`;
}
