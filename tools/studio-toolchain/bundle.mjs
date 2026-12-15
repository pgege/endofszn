#!/usr/bin/env node
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { copyFile, mkdir, mkdtemp, readFile, rename, rm, stat } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';

const run = promisify(execFile);
const options = Object.fromEntries(
  process.argv.slice(2).map(arg => {
    const [key, value] = arg.replace(/^--/, '').split('=');
    return [key, value ?? 'true'];
  }),
);
const design = path.resolve(options.design ?? 'templates/storefront');
const cacheDir = path.resolve(options.cache ?? 'apps/studio/static/storage/toolchains');
const registry = options.registry ?? 'http://host.docker.internal:4873';
const image = options.image ?? 'endofszn/studio-sandbox:local';
// The sandbox's platform, e.g. linux/arm64 for AgentCore Code Interpreter: the bundle's native binaries
// (Rolldown, Tailwind's oxide, ...) are installed for the platform npm runs on. Empty: the host's.
const platform = options.platform;

export async function lockfileHash(dir) {
  return createHash('sha256').update(await readFile(path.join(dir, 'package-lock.json'))).digest('hex');
}

async function main() {
  const hash = await lockfileHash(design);
  const target = path.join(cacheDir, `${hash}.tar.gz`);
  let cached = existsSync(target);
  if (!cached) {
    const work = await mkdtemp(path.join(os.tmpdir(), 'studio-toolchain-'));
    await copyFile(path.join(design, 'package.json'), path.join(work, 'package.json'));
    await copyFile(path.join(design, 'package-lock.json'), path.join(work, 'package-lock.json'));
    const auth = process.env.NPM_TOKEN ? ` "--//${new URL(registry).host}${new URL(registry).pathname}:_authToken=$NPM_TOKEN"` : '';
    const script = [
      'cd /work',
      `npm ci --no-audit --no-fund --loglevel=error --registry=${registry} --replace-registry-host=always${auth}`,
      'tar -czf /work/bundle.tar.gz node_modules',
    ].join(' && ');
    const env = process.env.NPM_TOKEN ? ['-e', 'NPM_TOKEN'] : [];
    // Run as the host's user, so what npm writes into the mounted work dir is ours to move and delete.
    // On Linux (CI) the container's root would own node_modules and the cleanup below fails with EACCES.
    const user = typeof process.getuid === 'function' ? ['--user', `${process.getuid()}:${process.getgid()}`, '-e', 'HOME=/tmp'] : [];
    await run('docker', ['run', '--rm', ...(platform ? ['--platform', platform] : []), '--add-host=host.docker.internal:host-gateway', ...user, ...env, '-v', `${work}:/work`, image, 'bash', '-lc', script], { maxBuffer: 64 * 1024 * 1024 });
    await mkdir(cacheDir, { recursive: true });
    await rename(path.join(work, 'bundle.tar.gz'), target);
    await rm(work, { recursive: true, force: true });
  }
  if (options.s3) await run('aws', ['s3', 'cp', target, `${options.s3.replace(/\/$/, '')}/${hash}.tar.gz`, '--only-show-errors']);
  const { size } = await stat(target);
  process.stdout.write(`${JSON.stringify({ hash, path: path.relative(process.cwd(), target), bytes: size, cached, uploaded: options.s3 ? `${options.s3.replace(/\/$/, '')}/${hash}.tar.gz` : null })}\n`);
  cached = true;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch(error => {
    console.error(error.stderr || error.message);
    process.exitCode = 1;
  });
}
