import { config as engine } from '../../engine/config';

export const config = {
  internalKey: engine.internalKey,
  commerceUrl: process.env.COMMERCE_INTERNAL_URL ?? 'http://localhost:3101',
  sandboxCommerceUrl: process.env.STUDIO_SANDBOX_COMMERCE_URL ?? 'http://host.docker.internal:3101',
  assetOrigin: process.env.STUDIO_ASSET_ORIGIN ?? '',
  checkoutOrigin: (process.env.CHECKOUT_ORIGIN ?? 'http://checkout.localhost:4200').replace(/\/+$/, ''),
};
