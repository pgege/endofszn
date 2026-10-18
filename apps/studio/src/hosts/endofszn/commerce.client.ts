import { Injectable } from '@nestjs/common';
import { config } from './config';

export interface Storefront {
  code: string;
  token: string;
  name: string;
  currencyCode: string;
  url: string;
}

const CACHE_MS = 5 * 60_000;

@Injectable()
export class CommerceClient {
  private readonly storefronts = new Map<string, { at: number; value: Storefront }>();

  async storefront(store: string, fresh = false): Promise<Storefront> {
    const cached = this.storefronts.get(store);
    if (!fresh && cached && Date.now() - cached.at < CACHE_MS) return cached.value;
    const response = await fetch(`${config.commerceUrl}/api/commerce/storefront?store=${encodeURIComponent(store)}`, { signal: AbortSignal.timeout(10_000) });
    if (!response.ok) throw new Error(`Commerce could not find the store ${store} (${response.status})`);
    const value = (await response.json()) as Storefront;
    this.storefronts.set(store, { at: Date.now(), value });
    return value;
  }
}
