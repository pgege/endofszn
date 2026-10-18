export type KitConfig = {
  store: string;
  channelToken: string;
  storeName: string;
  currencyCode: string;
  shopApi: string;
  apiOrigin: string;
  assetOrigin: string;
  checkoutOrigin: string | null;
  deployment: string | null;
  design: string | null;
  siteUrl: string | null;
  preview: { token: string } | null;
};

type KitGlobal = typeof globalThis & { __ENDOFSZN__?: Partial<KitConfig> & { content?: unknown } };

const DEFAULTS: KitConfig = {
  store: '',
  channelToken: '',
  storeName: '',
  currencyCode: 'USD',
  shopApi: '/shop-api',
  apiOrigin: '',
  assetOrigin: '',
  checkoutOrigin: null,
  deployment: null,
  design: null,
  siteUrl: null,
  preview: null,
};

const PUBLIC_KEYS = ['store', 'channelToken', 'storeName', 'currencyCode', 'checkoutOrigin', 'deployment', 'design', 'siteUrl'] as const;

export const CONFIG_META = 'endofszn-config';

let cached: KitConfig | null = null;

function fromEnvironment(): Partial<KitConfig> {
  const env = typeof process !== 'undefined' ? process.env : undefined;
  if (!env) return {};
  const value = (name: string) => env[name] || undefined;
  const entries: Partial<KitConfig> = {
    store: value('ENDOFSZN_STORE'),
    channelToken: value('ENDOFSZN_CHANNEL_TOKEN'),
    storeName: value('ENDOFSZN_STORE_NAME'),
    currencyCode: value('ENDOFSZN_CURRENCY'),
    shopApi: value('ENDOFSZN_SHOP_API'),
    apiOrigin: value('ENDOFSZN_API_ORIGIN'),
    assetOrigin: value('ENDOFSZN_ASSET_ORIGIN'),
    checkoutOrigin: value('ENDOFSZN_CHECKOUT_ORIGIN') ?? null,
    deployment: value('ENDOFSZN_DEPLOYMENT') ?? null,
    design: value('ENDOFSZN_DESIGN') ?? null,
    siteUrl: value('ENDOFSZN_SITE_URL') ?? null,
  };
  return Object.fromEntries(Object.entries(entries).filter(([, entry]) => entry !== undefined && entry !== null));
}

function fromMeta(): Partial<KitConfig> {
  if (typeof document === 'undefined') return {};
  const content = document.querySelector(`meta[name="${CONFIG_META}"]`)?.getAttribute('content');
  if (!content) return {};
  try {
    return JSON.parse(content) as Partial<KitConfig>;
  } catch {
    return {};
  }
}

export function getKitConfig(): KitConfig {
  if (cached) return cached;
  const injected = (globalThis as KitGlobal).__ENDOFSZN__ ?? {};
  const config = { ...DEFAULTS, ...fromEnvironment(), ...fromMeta(), ...injected } as KitConfig;
  if (typeof window !== 'undefined') cached = config;
  return config;
}

export function setKitConfig(next: Partial<KitConfig>): KitConfig {
  cached = { ...getKitConfig(), ...next };
  return cached;
}

export function publicConfig(config: KitConfig = getKitConfig()): Partial<KitConfig> {
  return Object.fromEntries(PUBLIC_KEYS.map(key => [key, config[key]]));
}

export function isPreview(): boolean {
  return getKitConfig().preview !== null;
}

export function injectedContent(): unknown {
  return (globalThis as KitGlobal).__ENDOFSZN__?.content;
}

export function apiUrl(path: string): string {
  return `${getKitConfig().apiOrigin}${path}`;
}
