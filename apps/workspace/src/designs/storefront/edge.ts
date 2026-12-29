import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { FileStore } from './storage';

/**
 * Compatibility with the edge that serves live storefronts (infrastructure/cloudformation/edge.yaml's
 * StorefrontRouterFunction). The router reads `live:<address>` from the routing store (a CloudFront KeyValueStore on
 * AWS, a JSON file locally), whose value is `<store>/<deployment>`, and rewrites the request to
 * `/d/<store>/<deployment>/<path>` in the web bucket. Deployment ids are UUIDs (the local edge only serves those).
 */

export const ASSET_CACHE = 'public, max-age=31536000, immutable';
export const PAGE_CACHE = 'public, max-age=0, s-maxage=31536000, must-revalidate';
export const SHELL_CACHE = 'public, max-age=0, s-maxage=60';

const TYPES: Record<string, string> = {
  html: 'text/html; charset=utf-8',
  js: 'text/javascript; charset=utf-8',
  mjs: 'text/javascript; charset=utf-8',
  css: 'text/css; charset=utf-8',
  json: 'application/json',
  data: 'text/x-script',
  svg: 'image/svg+xml',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  avif: 'image/avif',
  gif: 'image/gif',
  woff2: 'font/woff2',
  woff: 'font/woff',
  ttf: 'font/ttf',
  ico: 'image/x-icon',
  txt: 'text/plain; charset=utf-8',
  xml: 'application/xml',
  webmanifest: 'application/manifest+json',
};

export function contentType(file: string): string {
  return TYPES[file.split('.').pop()?.toLowerCase() ?? ''] ?? 'application/octet-stream';
}

export function cacheControlOf(file: string): string {
  return file.startsWith('assets/') ? ASSET_CACHE : PAGE_CACHE;
}

/** A store's address: the first label of its site's host (`https://acme.endofszn.com` → `acme`). */
export function addressOf(siteUrl: string): string {
  return new URL(siteUrl).hostname.split('.')[0];
}

export const liveKey = (address: string) => `live:${address}`;
export const liveValue = (store: string, deploymentId: string) => `${store}/${deploymentId}`;
/** Where a deployment's files live in the deploy storage (and the path the router rewrites to). */
export const deploymentPrefix = (store: string, deploymentId: string) => `d/${store}/${deploymentId}`;
/**
 * The key that remembers which `live:` key a store owns, so a store whose address changes doesn't leave its old
 * address serving. The router never reads it (store addresses can't contain `:`).
 */
export const storeKey = (store: string) => `store:${store}`;

export interface RoutingStore {
  get(key: string): Promise<string | null>;
  put(key: string, value: string): Promise<void>;
  delete(key: string): Promise<void>;
}

/** The routing store as a JSON file, which the local edge reads (the studio's static/edge/routing.json format). */
export class LocalRoutingStore implements RoutingStore {
  private pending: Promise<unknown> = Promise.resolve();

  constructor(private readonly file: string) {}

  async get(key: string): Promise<string | null> {
    return (await this.read())[key] ?? null;
  }

  put(key: string, value: string): Promise<void> {
    return this.change(values => void (values[key] = value));
  }

  delete(key: string): Promise<void> {
    return this.change(values => void delete values[key]);
  }

  private async read(): Promise<Record<string, string>> {
    try {
      return JSON.parse(await readFile(this.file, 'utf8')) as Record<string, string>;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return {};
      throw error;
    }
  }

  private change(edit: (values: Record<string, string>) => void): Promise<void> {
    const next = this.pending.then(async () => {
      const values = await this.read();
      edit(values);
      await mkdir(path.dirname(this.file), { recursive: true });
      const temp = `${this.file}.${process.pid}.tmp`;
      await writeFile(temp, JSON.stringify(values, null, 2));
      await rename(temp, this.file);
    });
    this.pending = next.catch(() => undefined);
    return next;
  }
}

export interface EdgeRequest {
  uri: string;
  headers: Record<string, { value: string } | undefined>;
}
export type EdgeResult = EdgeRequest | { statusCode: number; statusDescription?: string };
export type Router = (event: { request: EdgeRequest }) => Promise<EdgeResult>;

/**
 * The router's source exactly as CloudFront runs it: the FunctionCode block of StorefrontRouterFunction in edge.yaml,
 * so the local edge can't drift from AWS.
 */
export function routerSource(edgeTemplate: string): string {
  const lines = edgeTemplate.split('\n');
  const start = lines.findIndex(line => /^\s*StorefrontRouterFunction:\s*$/.test(line));
  const code = start === -1 ? -1 : lines.findIndex((line, index) => index > start && /^\s*FunctionCode:\s*\|\s*$/.test(line));
  if (code === -1) throw new Error("edge.yaml has no StorefrontRouterFunction with a FunctionCode block");
  const indent = lines[code].search(/\S/);
  const body: string[] = [];
  for (const line of lines.slice(code + 1)) {
    if (line.trim() && line.search(/\S/) <= indent) break;
    body.push(line);
  }
  const margin = Math.min(...body.filter(line => line.trim()).map(line => line.search(/\S/)));
  return body.map(line => line.slice(margin)).join('\n').trim();
}

/** Runs the CloudFront function in this process, against a routing store. */
export function loadRouter(values: Pick<RoutingStore, 'get'>, source: string): Router {
  const body = source.replace(/^import cf from 'cloudfront';\s*$/m, '');
  const cf = {
    kvs: () => ({
      get: async (key: string) => {
        const value = await values.get(key);
        if (value === null) throw new Error(`The key ${key} does not exist`);
        return value;
      },
    }),
  };
  return new Function('cf', `${body}\nreturn handler;`)(cf) as Router;
}

const DEPLOYMENT_URI = /^\/d\/([a-z0-9][a-z0-9-]*)\/([0-9a-f-]{36})\/(.*)$/;

/** A file of a deployment, as the edge serves it: the exact file, else a page's SPA shell. */
export async function deploymentFile(storage: FileStore, uri: string): Promise<{ body: Buffer; type: string; cache: string } | null> {
  const match = DEPLOYMENT_URI.exec(uri);
  if (!match || match[3].split('/').includes('..')) return null;
  const prefix = deploymentPrefix(match[1], match[2]);
  const file = match[3] || 'index.html';
  const exact = await storage.get(`${prefix}/${file}`);
  if (exact) return { body: exact, type: contentType(file), cache: cacheControlOf(file) };
  if (file !== 'index.html' && !file.endsWith('/index.html')) return null;
  const shell = await storage.get(`${prefix}/__spa-fallback.html`);
  return shell ? { body: shell, type: contentType('index.html'), cache: SHELL_CACHE } : null;
}
