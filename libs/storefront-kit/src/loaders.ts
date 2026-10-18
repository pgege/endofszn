import { publicConfig, type KitConfig } from './config.js';

export type KitData = { config: Partial<KitConfig> };

export async function kitLoader(): Promise<KitData> {
  return { config: publicConfig() };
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
