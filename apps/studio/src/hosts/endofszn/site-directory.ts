import { Injectable } from '@nestjs/common';
import { config } from './config';
import { type Site, SiteDirectory } from '../../engine/ports';
import { CommerceClient } from './commerce.client';

@Injectable()
export class CommerceSiteDirectory extends SiteDirectory {
  constructor(private readonly commerce: CommerceClient) {
    super();
  }

  async site(store: string, options: { fresh?: boolean } = {}): Promise<Site> {
    const storefront = await this.commerce.storefront(store, options.fresh);
    return { code: storefront.code, name: storefront.name, url: storefront.url };
  }

  async buildEnv(store: string, design: string, deployment?: { id: string; siteUrl: string; paths: string[] | null }): Promise<Record<string, string>> {
    const storefront = await this.commerce.storefront(store);
    return {
      ENDOFSZN_STORE: storefront.code,
      ENDOFSZN_CHANNEL_TOKEN: storefront.token,
      ENDOFSZN_STORE_NAME: storefront.name,
      ENDOFSZN_CURRENCY: storefront.currencyCode,
      ENDOFSZN_SHOP_API: `${config.sandboxCommerceUrl}/shop-api`,
      ENDOFSZN_DESIGN: design,
      ...(config.assetOrigin ? { ENDOFSZN_ASSET_ORIGIN: config.assetOrigin } : {}),
      ...(deployment
        ? {
            ENDOFSZN_DEPLOYMENT: deployment.id,
            ENDOFSZN_SITE_URL: deployment.siteUrl,
            ENDOFSZN_CHECKOUT_ORIGIN: config.checkoutOrigin,
            ...(deployment.paths ? { ENDOFSZN_PRERENDER_PATHS: JSON.stringify(deployment.paths) } : {}),
          }
        : {}),
    };
  }

  async previewConfig(store: string, design: string): Promise<Record<string, unknown>> {
    const storefront = await this.commerce.storefront(store);
    return {
      store: storefront.code,
      channelToken: storefront.token,
      storeName: storefront.name,
      currencyCode: storefront.currencyCode,
      design,
      shopApi: '/shop-api',
      ...(config.assetOrigin ? { assetOrigin: config.assetOrigin } : {}),
    };
  }
}
