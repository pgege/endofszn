import { config as engine } from '@pgege/kaboo-studio';

export const config = {
  internalKey: engine.internalKey,
  commerceUrl: process.env.COMMERCE_INTERNAL_URL ?? 'http://localhost:3101',
  // Read when used: the laptop's tunnel can get a new address while the studio runs.
  get sandboxCommerceUrl() {
    return process.env.STUDIO_SANDBOX_COMMERCE_URL ?? 'http://host.docker.internal:3101';
  },
  assetOrigin: process.env.STUDIO_ASSET_ORIGIN ?? '',
  checkoutOrigin: (process.env.CHECKOUT_ORIGIN ?? 'http://checkout.localhost:4210').replace(/\/+$/, ''),
};
