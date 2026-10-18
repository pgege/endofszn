import { STUDIO_INTERNAL_HEADER, type StudioActivity } from '@endofszn/studio-contract';
import { Injectable } from '@nestjs/common';
import { config } from '../config';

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

  async recordActivity(activity: StudioActivity): Promise<void> {
    const response = await fetch(`${config.commerceUrl}/internal/studio/activity`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', [STUDIO_INTERNAL_HEADER]: config.internalKey },
      body: JSON.stringify(activity),
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) throw new Error(`Commerce answered ${response.status}`);
  }

  async sessionEnv(store: string, designId: string): Promise<string> {
    const storefront = await this.storefront(store);
    const quote = (value: string) => `'${value.replace(/'/g, `'\\''`)}'`;
    const entries: Record<string, string> = {
      ENDOFSZN_STORE: storefront.code,
      ENDOFSZN_CHANNEL_TOKEN: storefront.token,
      ENDOFSZN_STORE_NAME: storefront.name,
      ENDOFSZN_CURRENCY: storefront.currencyCode,
      ENDOFSZN_SHOP_API: `${config.sandboxCommerceUrl}/shop-api`,
      ENDOFSZN_DESIGN: designId,
      ...(config.assetOrigin ? { ENDOFSZN_ASSET_ORIGIN: config.assetOrigin } : {}),
    };
    return `${Object.entries(entries)
      .map(([key, value]) => `${key}=${quote(value)}`)
      .join('\n')}\n`;
  }
}
