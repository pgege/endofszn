import type { Sandbox } from '@pgege/kaboo-workspace/server';
import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import type { FileStore } from './storage';
import { packTar, unpackTar } from './tar';

/**
 * Building a design in a sandbox: the design's files go in as one archive, node_modules come from the sandbox
 * template (E2B bakes them per lockfile), the cache, or `npm ci` against the registry (sandboxes reach nothing else),
 * and the built site comes back as one archive. Ported from kaboo-studio's workspace prepare, toolchain install and
 * build scripts.
 */

/** Where the design lives in the sandbox; E2B templates bake node_modules here. */
export const ROOT = '/workspace/design';

const INSTALL_MS = 15 * 60_000;
const BUILD_MS = 15 * 60_000;
const OUTPUT_CHARS = 4000;

/** Folders never copied from a design (as tools/storefront-toolchain/template-files.mjs), at any depth. */
const SKIP_DIRS = new Set(['node_modules', 'build', '.react-router', 'dist', 'coverage', '.git']);
const SKIP_FILES = new Set(['project.json', '.DS_Store']);
const SKIP_TOP = new Set(['.studio']);

/** A design's files from a checked-out working tree. */
export async function readDesign(dir: string): Promise<Map<string, Buffer>> {
  const files = new Map<string, Buffer>();
  const walk = async (prefix: string) => {
    for (const entry of await readdir(path.join(dir, prefix), { withFileTypes: true })) {
      const relative = `${prefix}${entry.name}`;
      if (entry.isDirectory()) {
        if (!SKIP_DIRS.has(entry.name) && !(prefix === '' && SKIP_TOP.has(entry.name))) await walk(`${relative}/`);
      } else if (entry.isFile() && !SKIP_FILES.has(entry.name)) {
        files.set(relative, await readFile(path.join(dir, relative)));
      }
    }
  };
  await walk('');
  return files;
}

const RR_WRAPPER = "import config from './react-router.config.original';\n\nexport default { ...config, basename: process.env.STUDIO_BASE ?? '/' };\n";
const VITE_WRAPPER =
  "import config from './vite.config.original';\n\nconst base = process.env.STUDIO_BASE ?? '/';\n\nexport default typeof config === 'function' ? (env: never) => ({ ...(config as (env: never) => object)(env), base }) : { ...config, base };\n";

/**
 * The files for a build served under a path (a preview): the design's React Router and Vite configs wrapped so the
 * app's basename and asset base come from STUDIO_BASE.
 */
export function withBase(files: Map<string, Buffer>): Map<string, Buffer> {
  const out = new Map(files);
  for (const [name, wrapper] of [
    ['react-router.config.ts', RR_WRAPPER],
    ['vite.config.ts', VITE_WRAPPER],
  ] as const) {
    const original = out.get(name);
    if (!original) continue;
    out.set(name.replace(/\.ts$/, '.original.ts'), original);
    out.set(name, Buffer.from(wrapper));
  }
  return out;
}

export const shellQuote = (value: string) => `'${value.replace(/'/g, `'\\''`)}'`;

export function envFile(entries: Record<string, string>): string {
  return `${Object.entries(entries)
    .map(([key, value]) => `${key}=${shellQuote(value)}`)
    .join('\n')}\n`;
}

export const sha256 = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');

const tail = (text: string) => text.trim().slice(-OUTPUT_CHARS);
const outputOf = (result: { stdout: string; stderr: string; timedOut: boolean }, what: string) =>
  result.timedOut ? `${what} ran out of time.\n${tail(result.stdout + result.stderr)}` : tail(`${result.stdout}\n${result.stderr}`);

/** Every command runs in the design with its environment (store settings, memory) loaded from env.sh. */
const inDesign = (command: string) => `cd ${ROOT} && set -a && . .studio/state/env.sh && set +a && ${command}`;

export interface Step {
  ok: boolean;
  output: string;
}

export interface Registry {
  url: string;
  scopes: string[];
  token: string | null;
}

/** One design, prepared in one sandbox, for type checks and builds. */
/** The npm settings for the registry storefront packages come from (sandboxes have no other way out). */
export function npmrcFor(registry: Registry): string {
  const auth = registry.token ? [`${registry.url.replace(/^https?:/, '')}:_authToken=${registry.token}`] : [];
  return [`registry=${registry.url}`, ...registry.scopes.map(scope => `${scope}:registry=${registry.url}`), ...auth, 'replace-registry-host=always', 'audit=false', 'fund=false', ''].join('\n');
}

export class DesignBuild {
  constructor(private readonly sandbox: Sandbox) {}

  /** Replaces the sandbox's design with these files and settings, and installs its packages. */
  async prepare(files: Map<string, Buffer>, env: Record<string, string>, registry: Registry, cache: FileStore | null, memoryMb: number): Promise<Step & { packages?: 'template' | 'cache' | 'install' }> {
    const lockfile = files.get('package-lock.json');
    if (!lockfile) return { ok: false, output: 'The design has no package-lock.json, so its packages can’t be installed.' };
    const cleared = await this.sandbox.exec(`mkdir -p ${ROOT} && cd ${ROOT} && find . -mindepth 1 -maxdepth 1 ! -name node_modules ! -name .studio -exec rm -rf {} + && mkdir -p .studio/state`);
    if (cleared.exitCode !== 0) throw new Error(`The sandbox couldn't be cleared: ${tail(cleared.stderr)}`);
    await this.extract(packTar(files), ROOT);
    const npmrc = npmrcFor(registry);
    await this.sandbox.writeFile(`${ROOT}/.npmrc`, npmrc, 0o600);
    await this.sandbox.writeFile(`${ROOT}/.studio/state/env.sh`, `${envFile(env)}NODE_OPTIONS=${shellQuote(`--max-old-space-size=${memoryMb}`)}\n`, 0o600);
    return this.install(lockfile, cache);
  }

  private async install(lockfile: Buffer, cache: FileStore | null): Promise<Step & { packages?: 'template' | 'cache' | 'install' }> {
    const marker = sha256(lockfile);
    const installed = (await this.sandbox.readFile(`${ROOT}/.studio/state/lockfile.sha`))?.toString('utf8').trim();
    if (installed === marker) return { ok: true, output: '', packages: 'template' };
    await this.sandbox.exec(`rm -rf ${ROOT}/node_modules ${ROOT}/.studio/state/lockfile.sha`);
    const key = `toolchains/${marker}.tar.gz`;
    const cached = cache ? await cache.get(key) : null;
    let packages: 'cache' | 'install' = 'cache';
    if (cached) {
      await this.extract(cached, ROOT);
    } else {
      packages = 'install';
      const result = await this.sandbox.exec(inDesign('npm ci --loglevel=error 2>&1'), { timeoutMs: INSTALL_MS });
      if (result.exitCode !== 0) return { ok: false, output: `Installing packages failed.\n${outputOf(result, 'npm ci')}` };
      if (cache) {
        const packed = await this.sandbox.exec(`tar -czf /tmp/node_modules.tgz -C ${ROOT} node_modules`, { timeoutMs: INSTALL_MS });
        const archive = packed.exitCode === 0 ? await this.sandbox.readFile('/tmp/node_modules.tgz') : null;
        if (archive) await cache.put(key, archive, 'application/gzip');
        await this.sandbox.exec('rm -f /tmp/node_modules.tgz');
      }
    }
    await this.sandbox.writeFile(`${ROOT}/.studio/state/lockfile.sha`, `${marker}\n`);
    return { ok: true, output: '', packages };
  }

  /** The design's own type check (`npm run typecheck`: route types, then the compiler). */
  async typecheck(): Promise<Step> {
    const result = await this.sandbox.exec(inDesign('npm run --silent typecheck 2>&1'), { timeoutMs: BUILD_MS });
    return { ok: result.exitCode === 0, output: outputOf(result, 'The type check') };
  }

  /**
   * A production build (`react-router build`), served at `base` ('/' for live sites). `sample` renders a sample of
   * the catalog (checks and previews); otherwise every page is rendered. Returns the built client files.
   */
  async build(base: string, prerender: 'sample' | 'all'): Promise<Step & { files: Map<string, Buffer> }> {
    const env = [`STUDIO_BASE=${shellQuote(base)}`, ...(prerender === 'sample' ? ['STUDIO_PRERENDER=sample'] : []), 'NODE_ENV=production'].join(' ');
    const result = await this.sandbox.exec(inDesign(`rm -rf build && ${env} npx --no-install react-router build 2>&1`), { timeoutMs: BUILD_MS });
    if (result.exitCode !== 0) return { ok: false, output: outputOf(result, 'The build'), files: new Map() };
    // Pages rendered under a base land in build/client<base>: move them to the root, beside the assets.
    const flatten =
      base === '/'
        ? ''
        : `if [ -d build/client${base} ]; then cp -R build/client${base}. build/client/ && rm -rf build/client${base} && find build/client -depth -type d -empty -delete; fi && `;
    const packed = await this.sandbox.exec(`cd ${ROOT} && ${flatten}tar -czf /tmp/client.tgz -C build/client .`, { timeoutMs: BUILD_MS });
    const archive = packed.exitCode === 0 ? await this.sandbox.readFile('/tmp/client.tgz') : null;
    if (!archive) return { ok: false, output: `The build output couldn't be collected from the sandbox. ${tail(packed.stderr)}`, files: new Map() };
    await this.sandbox.exec('rm -f /tmp/client.tgz');
    return { ok: true, output: tail(result.stdout), files: unpackTar(archive) };
  }

  /** Writes an archive into the sandbox and unpacks it there (the sandbox interface moves one file at a time). */
  private async extract(archive: Buffer, into: string): Promise<void> {
    const temp = `/tmp/storefront-${sha256(archive).slice(0, 16)}.tgz`;
    await this.sandbox.writeFile(temp, archive);
    const result = await this.sandbox.exec(`tar -xzf ${temp} -C ${shellQuote(into)} && rm -f ${temp}`, { timeoutMs: INSTALL_MS });
    if (result.exitCode !== 0) throw new Error(`Unpacking in the sandbox failed: ${tail(result.stderr)}`);
  }
}

/**
 * The part of a failed build worth showing a person, at most 1,500 characters without colour codes: from the first
 * line that says what failed (the message and where), without stack frames and npm's notices; the output's last
 * lines when nothing says so.
 */
export function buildProblem(error: string): string {
  // eslint-disable-next-line no-control-regex
  const lines = error.replace(/\u001b\[[0-9;]*m/g, '').split('\n');
  const noise = (line: string) => /^\s+at\s/.test(line) || /^npm notice/.test(line.trim()) || /^\s*errors: \[Getter\/Setter\]\s*$/.test(line) || /^\s*}\s*$/.test(line);
  const first = lines.findIndex(line => /✗|\bfailed\b|\berror\b|cannot|could not|not found/i.test(line) && !noise(line));
  const kept = (first >= 0 ? lines.slice(first) : lines.slice(-30)).filter(line => !noise(line));
  const text = kept.join('\n').trim();
  return text.length > 1500 ? `${text.slice(0, 1500)}…` : text;
}
