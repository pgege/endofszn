import { getKitConfig, publicConfig, type KitConfig } from './config.js';
import { shopRequest } from './shop/client.js';

export type KitData = { config: Partial<KitConfig>; content: unknown };

const STOREFRONT_CONTENT = 'query KitContent($design: String) { storefrontContent(design: $design) }';

export async function loadPublishedContent(): Promise<unknown> {
  const config = getKitConfig();
  if (!config.channelToken) return null;
  try {
    return (await shopRequest<{ storefrontContent: unknown }>(STOREFRONT_CONTENT, { design: config.design })).storefrontContent;
  } catch {
    return null;
  }
}

export async function kitLoader(): Promise<KitData> {
  return { config: publicConfig(), content: await loadPublishedContent() };
}

export async function kitClientLoader({ serverLoader }: { serverLoader: () => Promise<unknown> }): Promise<KitData> {
  try {
    return (await serverLoader()) as KitData;
  } catch {
    return kitLoader();
  }
}

export function clientLoaderFor<Args, Data>(load: (args: Args) => Promise<Data>) {
  return async (args: Args & { serverLoader: () => Promise<unknown> }): Promise<Data> => {
    try {
      return (await args.serverLoader()) as Data;
    } catch {
      return load(args);
    }
  };
}
