import type { Price } from './types.js';

export function formatMoney(minorUnits: number, currencyCode: string, locale?: string): string {
  return new Intl.NumberFormat(locale, { style: 'currency', currency: currencyCode }).format(minorUnits / 100);
}

export function lowestPrice(price: Price): number {
  return price.__typename === 'PriceRange' ? price.min : price.value;
}

export function priceLabel(price: Price, currencyCode: string, locale?: string): string {
  if (price.__typename === 'PriceRange' && price.min !== price.max) return `From ${formatMoney(price.min, currencyCode, locale)}`;
  return formatMoney(lowestPrice(price), currencyCode, locale);
}
