import brMenChino from '../../../api/_lib/brands/fixtures/br-men-chino.html?raw';
import brMenSweater from '../../../api/_lib/brands/fixtures/br-men-sweater.html?raw';
import brMenTee from '../../../api/_lib/brands/fixtures/br-men-tee.html?raw';
import brWomenDress from '../../../api/_lib/brands/fixtures/br-women-dress.html?raw';
import brWomenTee from '../../../api/_lib/brands/fixtures/br-women-tee.html?raw';
import menPantsText from '../../../api/_lib/brands/fixtures/br-chart-menPants.json?raw';
import menShirtsText from '../../../api/_lib/brands/fixtures/br-chart-menShirts.json?raw';
import womenDressesText from '../../../api/_lib/brands/fixtures/br-chart-womenDresses.json?raw';
import womenTopsText from '../../../api/_lib/brands/fixtures/br-chart-womenTops.json?raw';
import imogenText from '../../../api/_lib/brands/fixtures/brandy-imogen-top.json?raw';
import sweatpantsText from '../../../api/_lib/brands/fixtures/brandy-anastasia-sweatpants-8.json?raw';
import tankText from '../../../api/_lib/brands/fixtures/brandy-taya-tank.json?raw';
import type { ShopifyProduct } from '@api/brands/shopify';
import type { BrandFixtures } from './brandSweep';

const json = (text: string): unknown => JSON.parse(text);

export const BRAND_FIXTURES: BrandFixtures = {
  gap: [
    { html: brWomenTee, pid: '834994312', chart: json(womenTopsText) },
    { html: brMenTee, pid: '811426012', chart: json(menShirtsText) },
    { html: brMenSweater, pid: '817422082', chart: json(menShirtsText) },
    { html: brMenChino, pid: '649161022', chart: json(menPantsText) },
    { html: brWomenDress, pid: '873161002', chart: json(womenDressesText) },
  ],
  shopify: [json(imogenText) as ShopifyProduct, json(sweatpantsText) as ShopifyProduct, json(tankText) as ShopifyProduct],
};
