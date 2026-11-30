import { APP_MODE } from './mode';

/**
 * Demo image assets (generated mock-up images supplied for the proposal, NOT photos of real
 * products). They are shown only in DEMO builds: a LIVE company must never see another
 * company's mock-ups, even if its product codes happen to match.
 */
const PRODUCT_IMAGES: Record<string, string> = {
  'NS-100': '/assets/sme/products/ns-100.webp',
  'NS-110': '/assets/sme/products/ns-110.webp',
  'NS-200': '/assets/sme/products/ns-200.webp',
  'NS-300': '/assets/sme/products/ns-300.webp',
  'NS-400': '/assets/sme/products/ns-400.webp',
  'NS-500': '/assets/sme/products/ns-500.webp',
  'NS-900': '/assets/sme/products/ns-900.webp',
  'GS-100': '/assets/gm/products/gs-100.webp',
  'GS-100P': '/assets/gm/products/gs-100p.webp',
  'GS-220': '/assets/gm/products/gs-220.webp',
  'GS-350': '/assets/gm/products/gs-350.webp',
  'GE-410': '/assets/gm/products/ge-410.webp',
  'GA-520': '/assets/gm/products/ga-520.webp',
  'GP-610': '/assets/gm/products/gp-610.webp',
};

const PORTAL_BANNERS: Record<string, string> = {
  sme: '/assets/sme/portal/banner.webp',
  gm: '/assets/gm/portal/banner.webp',
};

export const DEMO_IMAGES_ENABLED = APP_MODE === 'DEMO';

export function productImage(code: string): string | null {
  return DEMO_IMAGES_ENABLED ? PRODUCT_IMAGES[code] ?? null : null;
}

export function portalBanner(slug: string): string | null {
  return DEMO_IMAGES_ENABLED ? PORTAL_BANNERS[slug] ?? null : null;
}

/** Quick-action images, keyed by the action label in the tenant profile. */
const QUICK_IMAGES: Record<string, Record<string, string>> = {
  sme: {
    '제품 검색': '/assets/sme/portal/qa-product-search.webp',
    '견적 요청': '/assets/sme/portal/qa-quote.webp',
    '샘플 요청': '/assets/sme/portal/qa-sample.webp',
    재주문: '/assets/sme/portal/qa-reorder.webp',
    '생산·배송 현황': '/assets/sme/portal/qa-delivery.webp',
    문의하기: '/assets/sme/portal/qa-inquiry.webp',
  },
  gm: {
    '용도별 제품': '/assets/gm/portal/qa-use-case.webp',
    '소재 추천': '/assets/gm/portal/qa-finder.webp',
    '샘플 요청': '/assets/gm/portal/qa-sample.webp',
    기술상담: '/assets/gm/portal/qa-consult.webp',
    '견적·발주': '/assets/gm/portal/qa-quote.webp',
    기술자료: '/assets/gm/portal/qa-documents.webp',
  },
};

export function quickActionImage(slug: string, label: string): string | null {
  return DEMO_IMAGES_ENABLED ? QUICK_IMAGES[slug]?.[label] ?? null : null;
}
