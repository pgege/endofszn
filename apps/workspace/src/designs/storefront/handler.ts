import type { NextFunction, Request, Response } from 'express';
import { readFileSync } from 'node:fs';
import express from 'express';
import { createServer, request as httpRequest, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { ASSET_CACHE, contentType, deploymentFile, liveKey, loadRouter, routerSource, type RoutingStore, type Router } from './edge';
import type { FileStore } from './storage';

/** Where previews are served: under the service's own path, which the ALB routes to it on every host. */
export const PREVIEW_PATH = '/api/agent/workspace/previews';

export interface PreviewAddress {
  store: string;
  commit: string;
  key: string;
  /** The file asked for, relative to the preview's root ('' for the home page). */
  file: string;
}

const PREVIEW = new RegExp(`^${PREVIEW_PATH}/([a-z0-9][a-z0-9-]*)/([0-9a-f]{40}|[0-9a-f]{64})/([A-Za-z0-9_-]{32})(?:/(.*))?$`);

export function parsePreviewPath(pathname: string): PreviewAddress | null {
  const match = PREVIEW.exec(pathname);
  if (!match) return null;
  const file = decodeURIComponent(match[4] ?? '');
  if (file.split('/').includes('..')) return null;
  return { store: match[1], commit: match[2], key: match[3], file };
}

/** Where a preview's files live in the deploy storage. */
export const previewPrefix = (store: string, commit: string) => `p/${store}/${commit}`;

export interface HandlerParts {
  storage: FileStore;
  routing: RoutingStore;
  /** Checks a preview link's key. */
  verifyKey(store: string, commit: string, key: string): boolean;
  localEdge?: { port: number; edgeTemplate: string; upstream: string; platformPaths: RegExp };
}

/**
 * Serves previews (everywhere) and, with the local edge on, live sites by host the way CloudFront does, with the
 * platform's own paths (the Shop API, media) sent on to the web app. Previews' pages call those paths on the
 * preview's origin too, so locally they're sent on when the request comes from a preview page.
 */
export function storefrontHandler(parts: HandlerParts): (req: Request, res: Response, next: NextFunction) => void {
  let router: Router | undefined;
  const edge = parts.localEdge;
  return (req, res, next) => {
    void (async () => {
      const url = new URL(req.originalUrl ?? req.url, 'http://local');
      if (url.pathname.startsWith(`${PREVIEW_PATH}/`)) return servePreview(parts, url.pathname, req, res);
      if (!edge) return next();
      const host = req.headers.host ?? '';
      const fromPreview = new URL(req.headers.referer ?? 'http://local/', 'http://local').pathname.startsWith(`${PREVIEW_PATH}/`);
      if (fromPreview && edge.platformPaths.test(url.pathname) && !url.pathname.startsWith('/api/agent/workspace')) return proxy(req, res, edge.upstream, host);
      const label = host.split(':')[0].split('.')[0];
      if (!label || (await parts.routing.get(liveKey(label))) === null) return next();
      if (edge.platformPaths.test(url.pathname)) return proxy(req, res, edge.upstream, host);
      router ??= loadRouter(parts.routing, routerSource(readFileSync(edge.edgeTemplate, 'utf8')));
      const headers = { host: { value: host }, ...(req.headers.referer ? { referer: { value: req.headers.referer } } : {}) };
      const result = await router({ request: { uri: url.pathname, headers } });
      if ('statusCode' in result) return void res.status(result.statusCode).type('text/plain').end(result.statusDescription ?? '');
      if (!result.uri.startsWith('/d/')) return proxy(req, res, edge.upstream, host);
      const file = await deploymentFile(parts.storage, result.uri);
      if (!file) return void res.status(404).type('text/plain').end('Not Found');
      res.status(200).setHeader('content-type', file.type).setHeader('cache-control', 'no-cache').end(req.method === 'HEAD' ? undefined : file.body);
    })().catch(error => {
      if (!res.headersSent) res.status(502).type('text/plain');
      res.end(`The storefront couldn't be served: ${(error as Error).message}`);
    });
  };
}

/** The local edge's own server: live sites by host, and everything else (stores without a design) from the web app. */
export function localEdgeServer(parts: HandlerParts): Server {
  const edge = parts.localEdge;
  if (!edge) throw new Error('The local edge is off (no STOREFRONT_LOCAL_EDGE_PORT)');
  const app = express();
  app.disable('x-powered-by');
  app.use(storefrontHandler(parts));
  app.use((req, res) => proxy(req, res, edge.upstream, req.headers.host ?? ''));
  return createServer(app);
}

async function servePreview(parts: HandlerParts, pathname: string, req: Request, res: Response): Promise<void> {
  const address = parsePreviewPath(pathname);
  if (!address || !parts.verifyKey(address.store, address.commit, address.key)) return void res.status(404).type('text/plain').end('Not Found');
  const prefix = previewPrefix(address.store, address.commit);
  const send = (body: Buffer, name: string, cache: string) =>
    void res.status(200).setHeader('content-type', contentType(name)).setHeader('cache-control', cache).setHeader('x-robots-tag', 'noindex').end(req.method === 'HEAD' ? undefined : body);
  const file = address.file === '' || address.file.endsWith('/') ? `${address.file}index.html` : address.file;
  const exact = await parts.storage.get(`${prefix}/${file}`);
  if (exact) return send(exact, file, file.startsWith('assets/') ? ASSET_CACHE : 'private, no-cache');
  const last = file.slice(file.lastIndexOf('/') + 1);
  if (last.includes('.') && !last.endsWith('.html')) return void res.status(404).type('text/plain').end('Not Found');
  const page = last.includes('.') ? null : await parts.storage.get(`${prefix}/${file}/index.html`);
  if (page) return send(page, 'index.html', 'private, no-cache');
  const shell = await parts.storage.get(`${prefix}/__spa-fallback.html`);
  if (!shell) return void res.status(404).type('text/plain').end('This preview has no pages');
  send(shell, 'index.html', 'private, no-cache');
}

function proxy(req: IncomingMessage, res: ServerResponse, upstreamUrl: string, host: string): void {
  const upstream = new URL(upstreamUrl);
  const forward = httpRequest(
    { hostname: upstream.hostname, port: upstream.port, path: req.url, method: req.method, headers: { ...req.headers, host: `${host.split(':')[0]}:${upstream.port}` } },
    response => {
      res.writeHead(response.statusCode ?? 502, response.headers);
      response.pipe(res);
    },
  );
  forward.on('error', error => {
    if (!res.headersSent) res.writeHead(502, { 'content-type': 'text/plain' });
    res.end(`The web app at ${upstreamUrl} didn't answer: ${error.message}`);
  });
  req.pipe(forward);
}
