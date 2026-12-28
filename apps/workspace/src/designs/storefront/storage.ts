import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';

/**
 * Where built storefronts and caches live: a folder locally, an S3 bucket on AWS (see aws.ts). Keys are relative
 * paths with `/`.
 */
export interface FileStore {
  /** The file's bytes, or null when there's no such file. */
  get(key: string): Promise<Buffer | null>;
  put(key: string, body: Buffer | string, contentType: string, cacheControl?: string): Promise<void>;
  has(key: string): Promise<boolean>;
}

export class LocalFileStore implements FileStore {
  constructor(private readonly root: string) {}

  async get(key: string): Promise<Buffer | null> {
    try {
      return await readFile(this.resolve(key));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT' || (error as NodeJS.ErrnoException).code === 'EISDIR') return null;
      throw error;
    }
  }

  async put(key: string, body: Buffer | string): Promise<void> {
    const target = this.resolve(key);
    await mkdir(path.dirname(target), { recursive: true });
    // Written beside and renamed, so the local edge never serves half a file.
    const temp = `${target}.${process.pid}.tmp`;
    await writeFile(temp, body);
    await rename(temp, target);
  }

  async has(key: string): Promise<boolean> {
    return (await this.get(key)) !== null;
  }

  private resolve(key: string): string {
    const target = path.resolve(this.root, key);
    if (!target.startsWith(path.resolve(this.root) + path.sep)) throw new Error(`${key} is outside the storage folder`);
    return target;
  }
}

/** Uploads files under a prefix, 16 at a time, assets first so no page ever points at an asset that isn't there. */
export async function uploadFiles(target: FileStore, prefix: string, files: Map<string, Buffer>, type: (name: string) => string, cache: (name: string) => string): Promise<void> {
  const names = [...files.keys()];
  const ordered = [...names.filter(name => name.startsWith('assets/')), ...names.filter(name => !name.startsWith('assets/'))];
  for (let index = 0; index < ordered.length; index += 16) {
    await Promise.all(ordered.slice(index, index + 16).map(name => target.put(`${prefix}/${name}`, files.get(name)!, type(name), cache(name))));
  }
}
