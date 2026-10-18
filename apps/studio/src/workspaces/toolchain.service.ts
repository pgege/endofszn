import { Injectable } from '@nestjs/common';
import { existsSync } from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { config } from '../config';
import { Storage } from '../storage/storage';
import { sha256 } from '../versions/tree';
import type { Workspace, WorkspaceFile } from './workspace';

export class ToolchainError extends Error {}

@Injectable()
export class ToolchainService {
  private cachedScripts?: WorkspaceFile[];

  constructor(private readonly storage: Storage) {}

  async files(): Promise<WorkspaceFile[]> {
    this.cachedScripts ??= await Promise.all(
      (await readdir(config.toolchainScripts))
        .filter(name => name.endsWith('.mjs'))
        .map(async name => ({ path: `.studio/toolchain/${name}`, bytes: await readFile(path.join(config.toolchainScripts, name)) })),
    );
    const npmrc = [`registry=${config.npmRegistry}`, `@endofszn:registry=${config.npmRegistry}`, 'replace-registry-host=always', 'audit=false', 'fund=false', ''].join('\n');
    return [...this.cachedScripts, { path: '.npmrc', bytes: Buffer.from(npmrc) }];
  }

  key(lockfile: Buffer): string {
    return `toolchains/${sha256(lockfile)}.tar.gz`;
  }

  async install(workspace: Workspace, lockfile: Buffer | null): Promise<'cache' | 'install' | 'none'> {
    if (!lockfile) return 'none';
    const key = this.key(lockfile);
    if (await this.storage.has(key)) {
      const localPath = this.storage.localPath(key);
      await workspace.extract({
        url: await this.storage.signedUrl(key, 600),
        localPath: localPath && existsSync(localPath) ? localPath : null,
        bytes: async () => (await this.storage.get(key))!,
      });
      return 'cache';
    }
    const installed = await workspace.exec('npm ci --loglevel=error > .studio/state/npm.log 2>&1; code=$?; tail -n 40 .studio/state/npm.log; exit $code', 15 * 60_000);
    if (installed.exitCode !== 0) {
      throw new ToolchainError(`Installing packages failed. ${installed.stdout.slice(-1500)}`);
    }
    const packed = await workspace.exec('tar -czf .studio/state/toolchain.tgz node_modules', 600_000);
    if (packed.exitCode === 0) {
      await workspace
        .upload('.studio/state/toolchain.tgz', { url: await this.storage.signedPutUrl(key, 900), localPath: this.storage.localPath(key) })
        .catch(() => undefined);
      await workspace.exec('rm -f .studio/state/toolchain.tgz');
    }
    return 'install';
  }
}
