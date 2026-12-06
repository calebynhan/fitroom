import brMenChino from '../../../api/_lib/brands/fixtures/br-men-chino.html?raw';
import brMenSweater from '../../../api/_lib/brands/fixtures/br-men-sweater.html?raw';
import brMenTee from '../../../api/_lib/brands/fixtures/br-men-tee.html?raw';
import brWomenTee from '../../../api/_lib/brands/fixtures/br-women-tee.html?raw';
import menPants from '../../../api/_lib/brands/fixtures/br-chart-menPants.json';
import menShirts from '../../../api/_lib/brands/fixtures/br-chart-menShirts.json';
import womenTops from '../../../api/_lib/brands/fixtures/br-chart-womenTops.json';
import imogen from '../../../api/_lib/brands/fixtures/brandy-imogen-top.json';
import sweatpants from '../../../api/_lib/brands/fixtures/brandy-anastasia-sweatpants-8.json';
import type { ShopifyProduct } from '@api/brands/shopify';
import type { BrandFixtures } from './brandSweep';

export const BRAND_FIXTURES: BrandFixtures = {
  gap: [
    { html: brWomenTee, pid: '834994312', chart: womenTops },
    { html: brMenTee, pid: '811426012', chart: menShirts },
    { html: brMenSweater, pid: '817422082', chart: menShirts },
    { html: brMenChino, pid: '649161022', chart: menPants },
  ],
  shopify: [imogen as unknown as ShopifyProduct, sweatpants as unknown as ShopifyProduct],
};
