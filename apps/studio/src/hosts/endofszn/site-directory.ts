import { Injectable } from '@nestjs/common';
import { type Site, SiteDirectory } from '@pgege/kaboo-studio';
import { config } from './config';
import { CommerceClient } from './commerce.client';

const PICTURES = "add it to Assets with importAssetFromUrl and show it through the kit's Picture or Image";

const PREVIEW_HINTS = {
  blockedPicture: `The picture {source} is blocked on the live site, which only shows the store's own pictures: ${PICTURES}`,
  blockedRequest: "{method} {url} is blocked on the live site, which only talks to its own address: reach store data through the kit's Shop API helpers",
  missingPicture: `The picture {source} didn't load: there's no such file. Photos come from Assets: ${PICTURES}`,
  externalPicture: `The picture {source} didn't load, and the live site would block it anyway: ${PICTURES}`,
  media: { path: '/media/', message: "The picture {source} didn't load: media didn't answer for it, so check the asset is still in Assets" },
  api: {
    path: '/shop-api',
    refused: 'The Shop API refused a query: {message}. Check it with search_schema and validate on the Shop API',
    status: "The Shop API answered {status} to {method} {url}: the store's data didn't load",
    unreachable: "The Shop API didn't answer {method} {url}: {reason}",
  },
};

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
      hints: PREVIEW_HINTS,
    };
  }
}
