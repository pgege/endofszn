import type { CheckItem, PreviewScreen } from '@pgege/kaboo-workspace/artifacts';
import { DockerProvider, E2BProvider, type SandboxProvider } from '@pgege/kaboo-workspace/server';
import type { NextFunction, Request, Response } from 'express';
import { createHash, createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { CodeArtifactTokens, KeyValueStoreRouting, S3FileStore } from './aws';
import { DesignBuild, npmrcFor, readDesign, ROOT, withBase, type Registry } from './build';
import { addressOf, cacheControlOf, contentType, deploymentPrefix, liveKey, liveValue, LocalRoutingStore, PAGE_CACHE, storeKey, type RoutingStore } from './edge';
import type { Server } from 'node:http';
import { localEdgeServer, PREVIEW_PATH, previewPrefix, storefrontHandler } from './handler';
import type { StorefrontOptions } from './options';
import { checkedRoutes, pageChecks, pageChecksCouldnt, type ScreenshotFrame, screenshotPage, thumbnailOfPage } from './page-checks';
import { securityScan } from './security-scan';
import { kitAddsCanonical, robotsTxt, seoReview, sitemapXml, withConfigInShell, type Finding } from './seo';
import { LocalFileStore, uploadFiles, type FileStore } from './storage';

/**
 * EndofSzn's storefront designs as git: the checks, previews and publishing the design repositories' hooks call
 * (`@pgege/kaboo-workspace/artifacts`). Each call gets a checked-out working tree of one commit. Builds run in a
 * sandbox with the storefront template's packages and no internet; page checks run in Chromium against the commit's
 * preview; publishing uploads a deployment and points the store's address at it on the edge.

 */

export type { StorefrontOptions } from './options';
export { storefrontOptionsFromEnv } from './options';
export { PREVIEW_PATH } from './handler';

/** What a build needs to know about the store, from commerce (`GET /api/commerce/storefront?store=`). */
export interface SiteSettings {
  /** The store's code (its Vendure channel). */
  code: string;
  /** The channel token the Shop API is called with. */
  token: string;
  name: string;
  currencyCode: string;
  /** The store's storefront URL; its first host label is the store's address on the edge. */
  url: string;
}

export interface StorefrontDeps {
  provider: SandboxProvider;
  /** The store's settings, fresh (a publish uses them for the live address). */
  siteSettings(store: string): Promise<SiteSettings>;
  /** Told how long each step took (sandbox start, install, type check, build, upload, page checks, screenshot), in ms. */
  onTiming?(step: string, ms: number, detail: { store: string; commit?: string; ok?: boolean }): void;
}

/** Reads SiteSettings from commerce's storefront route. */
export function commerceSiteSettings(commerceUrl: string): (store: string) => Promise<SiteSettings> {
  return async store => {
    const response = await fetch(`${commerceUrl.replace(/\/+$/, '')}/api/commerce/storefront?store=${encodeURIComponent(store)}`, { signal: AbortSignal.timeout(10_000) });
    if (!response.ok) throw new Error(`Commerce could not find the store ${store} (${response.status})`);
    const body = (await response.json()) as SiteSettings;
    return { code: body.code, token: body.token, name: body.name, currencyCode: body.currencyCode, url: body.url };
  };
}

/** The sandbox provider for builds: the studio sandbox image locally, the storefront E2B template on AWS. */
export function storefrontSandboxes(options: StorefrontOptions): SandboxProvider {
  if (options.sandbox.kind === 'e2b') return new E2BProvider({ template: options.sandbox.template, allowOut: options.sandbox.allowOut, cwd: ROOT, connection: options.sandbox.domain ? { domain: options.sandbox.domain } : {} });
  return new DockerProvider({ image: options.sandbox.image, runArgs: ['--add-host', 'host.docker.internal:host-gateway', '--cpus', '2', '--memory', '8g'] });
}

export interface PreviewResult {
  url: string;
  /** The built pages (`index.html` files), for the page checks. */
  pages: string[];
}

const PREVIEW_MARKER = '.preview.json';
/** A built preview's small picture, served beside its pages. */
const THUMBNAIL = '__thumbnail.jpg';

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? '' : 's'}`;
const findings = (list: Finding[]) => list.map(finding => `${finding.path} ${finding.problem}`);

export class Storefronts {
  private readonly deployStorage: FileStore;
  private readonly cache: FileStore;
  private readonly routing: RoutingStore;
  private readonly registryTokens?: CodeArtifactTokens;
  private readonly previews = new Map<string, Promise<PreviewResult | { error: string }>>();
  private readonly routingLocks = new Map<string, Promise<unknown>>();

  constructor(
    private readonly options: StorefrontOptions,
    private readonly deps: StorefrontDeps,
  ) {
    const store = (spec: StorefrontOptions['deployStorage']) => (spec.kind === 's3' ? new S3FileStore(spec.bucket, spec.region) : new LocalFileStore(spec.dir));
    this.deployStorage = store(options.deployStorage);
    this.cache = store(options.cacheStorage);
    this.routing = options.routing.kind === 'kvs' ? new KeyValueStoreRouting(options.routing.arn) : new LocalRoutingStore(options.routing.file);
    if (options.registry.codeArtifact) this.registryTokens = new CodeArtifactTokens(options.registry.codeArtifact);
  }

  /**
   * The merge tier (blocking: a failure stops the merge) and the push tier (not blocking): the design's type check
   * and a production build, with the store's settings and a sample of its catalog rendered.
   */
  async buildChecks(store: string, dir: string, blocking: boolean): Promise<CheckItem[]> {
    const files = await readDesign(dir);
    const site = await this.deps.siteSettings(store);
    return this.inSandbox(`storefront-${store}-check`, async build => {
      const prepared = await this.timed('install', { store }, async () => build.prepare(files, this.buildEnv(site, null, null), await this.registry(), this.cache, this.options.buildMemoryMb), result => result.ok);
      if (!prepared.ok) {
        return [
          { name: 'packages', status: 'failed', message: prepared.output, blocks: blocking },
          { name: 'type check', status: 'couldnt', message: "The packages didn't install", blocks: blocking },
          { name: 'production build', status: 'couldnt', message: "The packages didn't install", blocks: blocking },
        ];
      }
      const typed = await this.timed('type check', { store }, () => build.typecheck(), result => result.ok);
      const built = await this.timed('build', { store }, () => build.build('/', 'sample'), result => result.ok);
      const pages = [...built.files.keys()].filter(name => name === 'index.html' || name.endsWith('/index.html')).length;
      return [
        { name: 'type check', status: typed.ok ? 'passed' : 'failed', message: typed.ok ? 'No type errors' : typed.output, blocks: blocking },
        { name: 'production build', status: built.ok ? 'passed' : 'failed', message: built.ok ? `Built ${plural(pages, 'page')} from a sample of the catalog` : built.output, blocks: blocking },
      ];
    });
  }

  /**
   * The live tier: the security scan (never overridable), the page checks on the version's preview (blocking, but
   * someone with the right may publish past them), and the SEO review (warnings that never block).
   */
  async liveChecks(store: string, dir: string): Promise<CheckItem[]> {
    const files = await readDesign(dir);
    const scan = securityScan(files);
    const items: CheckItem[] = [
      {
        name: 'security scan',
        status: scan.length ? 'failed' : 'passed',
        message: scan.length
          ? `${plural(scan.length, 'problem')}: ${scan
              .slice(0, 5)
              .map(finding => `${finding.file}:${finding.line} ${finding.problem}`)
              .join('; ')}`
          : 'Nothing unsafe in the code',
        blocks: true,
        overridable: false,
      },
    ];
    const site = await this.deps.siteSettings(store);
    const ref = this.previewRefFor(site, contentKey(files));
    const preview = await this.preview(store, ref, site, files);
    if ('error' in preview) {
      return [...items, { name: 'pages', status: 'failed', message: `The production build failed, so no page could be checked.\n${preview.error}`, blocks: true, overridable: false }];
    }
    items.push(...(preview.pages.length ? await this.timed('page checks', { store, commit: ref }, () => pageChecks(preview.url, checkedRoutes(preview.pages), { browserEndpoint: this.options.browserEndpoint })) : pageChecksCouldnt('The build rendered no pages')));
    const built = new Map<string, Buffer>();
    for (const name of [...preview.pages, '__spa-fallback.html']) {
      const bytes = await this.deployStorage.get(`${previewPrefix(store, ref)}/${name}`);
      if (bytes) built.set(name, bytes);
    }
    const seo = seoReview(built, { canonical: kitAddsCanonical(files.get('package.json'), this.options.kitPackage) });
    const notes = [...findings(seo.problems), ...findings(seo.warnings)];
    items.push({
      name: 'SEO review',
      status: seo.problems.length ? 'failed' : 'passed',
      message: notes.length ? `${plural(seo.problems.length, 'problem')}, ${plural(seo.warnings.length, 'warning')}: ${notes.slice(0, 5).join('; ')}${notes.length > 5 ? '…' : ''}` : `${plural(seo.pages.length, 'page')} reviewed`,
      blocks: false,
    });
    return items;
  }

  /**
   * A shareable preview of a set of design files: a production build served under its own signed path, keyed by
   * `previewRef`, so identical files (a copied design, a merge and its change request's last push) share one build.
   */
  async buildPreview(store: string, files: Map<string, Buffer>): Promise<{ ref: string; url: string } | { ref: string; error: string }> {
    const site = await this.deps.siteSettings(store);
    const ref = this.previewRefFor(site, contentKey(files));
    const result = await this.preview(store, ref, site, files);
    return 'error' in result ? { ref, error: result.error } : { ref, url: result.url };
  }

  /**
   * The key of a preview: the files (`contentKey`) and the settings the build gets (the store's name, currency and
   * address, the Shop API, checkout), so a changed setting builds a new preview instead of serving one built with
   * the old settings.
   */
  async previewRef(store: string, filesKey: string): Promise<string> {
    return this.previewRefFor(await this.deps.siteSettings(store), filesKey);
  }

  /**
   * The settings a design's build reads (the store, its Shop API as sandboxes reach it, its name, currency, address
   * and checkout), for an agent's computer, so `npm run build` there renders pages from the store as previews do.
   */
  async computerEnv(store: string): Promise<Record<string, string>> {
    return this.buildEnv(await this.deps.siteSettings(store), null, null);
  }

  private previewRefFor(site: SiteSettings, filesKey: string): string {
    const env = this.buildEnv(site, null, null);
    const settings = Object.keys(env)
      .sort()
      .map(name => `${name}=${env[name]}`)
      .join('\n');
    return createHash('sha256').update(`${filesKey}\n${settings}`).digest('hex');
  }

  /**
   * Publishes a version: builds it with the live site's settings and every page rendered, uploads it as a new
   * deployment with its sitemap and robots.txt, and points the store's address at it on the edge. The edge caches by
   * the rewritten `/d/<store>/<deployment>/` path, so a new deployment needs no invalidation.
   */
  async publish(store: string, designId: string, version: number, commit: string, dir: string): Promise<{ deploymentId: string; url: string }> {
    const files = await readDesign(dir);
    const site = await this.deps.siteSettings(store);
    const siteUrl = this.siteUrl(site);
    const deploymentId = randomUUID();
    const built = await this.inSandbox(`storefront-${store}-publish`, async build => {
      const prepared = await this.timed('install', { store }, async () => build.prepare(files, this.buildEnv(site, designId, { id: deploymentId, siteUrl }), await this.registry(), this.cache, this.options.buildMemoryMb), result => result.ok);
      if (!prepared.ok) throw new Error(`v${version} couldn't be built: ${prepared.output}`);
      const result = await this.timed('build', { store, commit }, () => build.build('/', 'all'), outcome => outcome.ok);
      if (!result.ok) throw new Error(`v${version}'s production build failed: ${result.output}`);
      return result.files;
    });
    const seo = seoReview(built, { canonical: false });
    withConfigInShell(built, this.options.brandId);
    const prefix = deploymentPrefix(store, deploymentId);
    await this.timed('upload', { store, commit }, () => uploadFiles(this.deployStorage, prefix, built, contentType, cacheControlOf));
    await this.deployStorage.put(`${prefix}/sitemap.xml`, sitemapXml(siteUrl, seo.indexable), 'application/xml', PAGE_CACHE);
    await this.deployStorage.put(`${prefix}/robots.txt`, robotsTxt(siteUrl), 'text/plain; charset=utf-8', PAGE_CACHE);
    await this.deployStorage.put(`${prefix}/.deployment.json`, JSON.stringify({ store, design: designId, version, commit, pages: seo.indexable, at: new Date().toISOString() }), 'application/json');
    await this.route(store, addressOf(site.url), deploymentId);
    return { deploymentId, url: siteUrl };
  }

  /**
   * The Express handler for previews (mount it on every environment, before the body parser: previews' requests to
   * the Shop API are passed on locally) and, locally, for live sites by host, as the local edge.
   */
  handler(): (req: Request, res: Response, next: NextFunction) => void {
    return storefrontHandler(this.handlerParts());
  }

  /**
   * Locally (STOREFRONT_LOCAL_EDGE_PORT), the live sites at `http://<store>.localhost:<port>`, as CloudFront serves
   * them on AWS: a store's live design, else the standard storefront from the web app. Null when it's off.
   */
  localEdgeServer(): Server | null {
    return this.options.localEdge ? localEdgeServer(this.handlerParts()) : null;
  }

  private handlerParts() {
    return { storage: this.deployStorage, routing: this.routing, verifyKey: (store: string, commit: string, key: string) => this.verifyKey(store, commit, key), localEdge: this.options.localEdge };
  }

  /** The store's live address. */
  siteUrl(site: SiteSettings): string {
    return this.options.liveUrlTemplate.replace('{address}', addressOf(site.url)).replace(/\/+$/, '');
  }

  /** A picture of a page of a preview (which must be built), as a data: URL. */
  async screenshot(store: string, ref: string, path: string, screen: PreviewScreen, frame: ScreenshotFrame = {}): Promise<string> {
    const picture = await this.timed('screenshot', { store, commit: ref }, () =>
      screenshotPage(new URL(path.replace(/^\//, ''), this.previewUrl(store, ref)).toString(), screen, { browserEndpoint: this.options.browserEndpoint, frame }),
    );
    return `data:image/jpeg;base64,${picture.toString('base64')}`;
  }

  /** Whether the preview with this key (`previewRef`) has been built. */
  async previewBuilt(store: string, ref: string): Promise<boolean> {
    return (await this.deployStorage.get(`${previewPrefix(store, ref)}/${PREVIEW_MARKER}`).catch(() => null)) !== null;
  }

  /** The link of a preview (whether or not it's built yet). */
  previewUrl(store: string, ref: string): string {
    return `${this.options.previewOrigin}${PREVIEW_PATH}/${store}/${ref}/${this.previewKey(store, ref)}/`;
  }

  /**
   * The environment a build gets (the kit reads it at build time): the store, its Shop API as the sandbox reaches
   * it, the live site's address and checkout for every build, and the deployment only when publishing.
   */
  private buildEnv(site: SiteSettings, design: string | null, deployment: { id: string; siteUrl: string } | null): Record<string, string> {
    return {
      ENDOFSZN_STORE: site.code,
      ENDOFSZN_CHANNEL_TOKEN: site.token,
      ENDOFSZN_STORE_NAME: site.name,
      ENDOFSZN_CURRENCY: site.currencyCode,
      ENDOFSZN_SHOP_API: `${this.options.sandboxCommerceUrl}/shop-api`,
      ENDOFSZN_SITE_URL: deployment?.siteUrl ?? this.siteUrl(site),
      ENDOFSZN_CHECKOUT_ORIGIN: this.options.checkoutOrigin,
      ...(design ? { ENDOFSZN_DESIGN: design } : {}),
      ...(deployment ? { ENDOFSZN_DEPLOYMENT: deployment.id } : {}),
    };
  }

  /** The preview of these files with these settings (`ref`), built if it isn't yet; one build per key at a time. */
  private preview(store: string, ref: string, site: SiteSettings, files: Map<string, Buffer>): Promise<PreviewResult | { error: string }> {
    const prefix = previewPrefix(store, ref);
    let pending = this.previews.get(prefix);
    if (!pending) {
      pending = this.buildPreviewOnce(store, ref, site, files).finally(() => this.previews.delete(prefix));
      this.previews.set(prefix, pending);
    }
    return pending;
  }

  private async buildPreviewOnce(store: string, ref: string, site: SiteSettings, files: Map<string, Buffer>): Promise<PreviewResult | { error: string }> {
    const prefix = previewPrefix(store, ref);
    const url = this.previewUrl(store, ref);
    const marker = await this.deployStorage.get(`${prefix}/${PREVIEW_MARKER}`);
    if (marker) return { url, pages: (JSON.parse(marker.toString('utf8')) as { pages: string[] }).pages };
    const base = new URL(url).pathname;
    const built = await this.inSandbox(`storefront-${store}-preview`, async build => {
      const prepared = await this.timed('install', { store }, async () => build.prepare(withBase(files), { ...this.buildEnv(site, null, null), STUDIO_BASE: base }, await this.registry(), this.cache, this.options.buildMemoryMb), result => result.ok);
      if (!prepared.ok) return { ok: false, output: prepared.output, files: new Map<string, Buffer>() };
      return this.timed('build', { store, commit: ref }, () => build.build(base, 'sample'), result => result.ok);
    });
    if (!built.ok) return { error: built.output };
    return this.storePreview(store, ref, built.files);
  }

  /** Uploads a built preview and writes its marker last (its presence means the whole preview is there). */
  private async storePreview(store: string, ref: string, files: Map<string, Buffer>): Promise<PreviewResult> {
    const prefix = previewPrefix(store, ref);
    withConfigInShell(files, this.options.brandId);
    await this.timed('upload', { store, commit: ref }, () => uploadFiles(this.deployStorage, prefix, files, contentType, cacheControlOf));
    const pages = [...files.keys()].filter(name => name === 'index.html' || name.endsWith('/index.html')).sort();
    const at = new Date().toISOString();
    await this.deployStorage.put(`${prefix}/${PREVIEW_MARKER}`, JSON.stringify({ ref, pages, at }), 'application/json');
    void this.takeThumbnail(store, ref, pages, at);
    return { url: this.previewUrl(store, ref), pages };
  }

  /**
   * A push's checks and its preview from one sandbox: packages installed once, the type check, and one production
   * build at the preview's address, which is uploaded as the preview. (Checking and previewing separately installed
   * and built twice.) A preview already built for these files and settings is reused, and only the type check runs.
   */
  async checkAndPreview(store: string, files: Map<string, Buffer>): Promise<{ ref: string; checks: CheckItem[]; preview: { url: string } | { error: string } }> {
    const site = await this.deps.siteSettings(store);
    const ref = this.previewRefFor(site, contentKey(files));
    const prefix = previewPrefix(store, ref);
    const url = this.previewUrl(store, ref);
    const base = new URL(url).pathname;
    const marker = await this.deployStorage.get(`${prefix}/${PREVIEW_MARKER}`);
    const previewed = marker ? (JSON.parse(marker.toString('utf8')) as { pages: string[] }).pages : null;
    let pending!: (result: PreviewResult | { error: string }) => void;
    // A preview asked for meanwhile (an open design page) waits for this build instead of starting another.
    if (!previewed && !this.previews.has(prefix)) {
      this.previews.set(prefix, new Promise(resolve => (pending = resolve)).finally(() => this.previews.delete(prefix)) as Promise<PreviewResult | { error: string }>);
    }
    const settle = (result: PreviewResult | { error: string }) => pending?.(result);
    const built = await this.inSandbox(`storefront-${store}-push`, async build => {
      const prepared = await this.timed('install', { store }, async () => build.prepare(withBase(files), { ...this.buildEnv(site, null, null), STUDIO_BASE: base }, await this.registry(), this.cache, this.options.buildMemoryMb), result => result.ok);
      if (!prepared.ok) return { prepared, typed: null, built: null };
      const typed = await this.timed('type check', { store }, () => build.typecheck(), result => result.ok);
      if (previewed) return { prepared, typed, built: null };
      return { prepared, typed, built: await this.timed('build', { store, commit: ref }, () => build.build(base, 'sample'), result => result.ok) };
    }).catch(error => {
      settle({ error: String(error) });
      throw error;
    });
    if (!built.prepared.ok || !built.typed) {
      settle({ error: built.prepared.output });
      return {
        ref,
        checks: [
          { name: 'packages', status: 'failed', message: built.prepared.output, blocks: false },
          { name: 'type check', status: 'couldnt', message: "The packages didn't install", blocks: false },
          { name: 'production build', status: 'couldnt', message: "The packages didn't install", blocks: false },
        ],
        preview: { error: built.prepared.output },
      };
    }
    const typeCheck: CheckItem = { name: 'type check', status: built.typed.ok ? 'passed' : 'failed', message: built.typed.ok ? 'No type errors' : built.typed.output, blocks: false };
    if (previewed) {
      return { ref, checks: [typeCheck, { name: 'production build', status: 'passed', message: `Built ${plural(previewed.length, 'page')} from a sample of the catalog`, blocks: false }], preview: { url } };
    }
    if (!built.built?.ok) {
      const output = built.built?.output ?? 'The build did not run';
      settle({ error: output });
      return { ref, checks: [typeCheck, { name: 'production build', status: 'failed', message: output, blocks: false }], preview: { error: output } };
    }
    const stored = await this.storePreview(store, ref, built.built.files).catch(error => ({ error: `The preview couldn't be uploaded: ${String(error)}` }));
    settle(stored);
    return {
      ref,
      checks: [typeCheck, { name: 'production build', status: 'passed', message: `Built ${plural('pages' in stored ? stored.pages.length : 0, 'page')} from a sample of the catalog`, blocks: false }],
      preview: 'error' in stored ? stored : { url },
    };
  }

  /**
   * The preview's small picture for lists, taken once after it's built; the marker then says it exists, so asking for
   * a preview never costs another storage read. A failure only means no picture.
   */
  private async takeThumbnail(store: string, ref: string, pages: string[], at: string): Promise<void> {
    const prefix = previewPrefix(store, ref);
    try {
      const picture = await this.timed('thumbnail', { store, commit: ref }, () => thumbnailOfPage(this.previewUrl(store, ref), { browserEndpoint: this.options.browserEndpoint }));
      await this.deployStorage.put(`${prefix}/${THUMBNAIL}`, picture, 'image/jpeg', 'public, max-age=31536000, immutable');
      await this.deployStorage.put(`${prefix}/${PREVIEW_MARKER}`, JSON.stringify({ ref, pages, at, thumbnail: true }), 'application/json');
    } catch {
      // No picture: the picker shows the design's name instead.
    }
  }

  /** The preview's small picture, once taken. */
  async thumbnailUrl(store: string, ref: string): Promise<string | null> {
    const marker = await this.deployStorage.get(`${previewPrefix(store, ref)}/${PREVIEW_MARKER}`).catch(() => null);
    return marker && (JSON.parse(marker.toString('utf8')) as { thumbnail?: boolean }).thumbnail ? `${this.previewUrl(store, ref)}${THUMBNAIL}` : null;
  }

  /**
   * Points the store's current address at one of its deployments (after its address changed, or when the edge's
   * routing store was recreated).
   */
  async routeTo(store: string, deploymentId: string): Promise<void> {
    const site = await this.deps.siteSettings(store);
    await this.route(store, addressOf(site.url), deploymentId);
  }

  /** Points the store's address at a deployment, one change per store at a time, freeing an address it no longer has. */
  private route(store: string, address: string, deploymentId: string): Promise<void> {
    const previous = this.routingLocks.get(store) ?? Promise.resolve();
    const next = previous.then(async () => {
      const key = liveKey(address);
      const owned = await this.routing.get(storeKey(store));
      await this.routing.put(key, liveValue(store, deploymentId));
      if (owned && owned !== key && (await this.routing.get(owned))?.startsWith(`${store}/`)) await this.routing.delete(owned);
      if (owned !== key) await this.routing.put(storeKey(store), key);
    });
    const settled = next.catch(() => undefined);
    this.routingLocks.set(store, settled);
    void settled.then(() => {
      if (this.routingLocks.get(store) === settled) this.routingLocks.delete(store);
    });
    return next;
  }

  /** The npm settings computers get, so an agent can install a design's packages (a token lasts 15 minutes on AWS). */
  async npmrc(): Promise<string> {
    return npmrcFor(await this.registry());
  }

  private async registry(): Promise<Registry> {
    return { url: this.options.registry.url, scopes: this.options.registry.scopes, token: this.registryTokens ? await this.registryTokens.get() : null };
  }

  /** Runs a step and reports how long it took. */
  private async timed<T>(step: string, detail: { store: string; commit?: string }, work: () => Promise<T>, ok?: (result: T) => boolean): Promise<T> {
    const started = performance.now();
    try {
      const result = await work();
      this.deps.onTiming?.(step, Math.round(performance.now() - started), { ...detail, ...(ok ? { ok: ok(result) } : {}) });
      return result;
    } catch (error) {
      this.deps.onTiming?.(step, Math.round(performance.now() - started), { ...detail, ok: false });
      throw error;
    }
  }

  private async inSandbox<T>(key: string, work: (build: DesignBuild) => Promise<T>): Promise<T> {
    const store = key.replace(/^storefront-/, '').replace(/-(check|preview|publish)$/, '');
    const sandbox = await this.timed('sandbox start', { store }, () => this.deps.provider.create({ key }));
    try {
      return await work(new DesignBuild(sandbox));
    } finally {
      await sandbox.kill().catch(() => undefined);
    }
  }

  private previewKey(store: string, commit: string): string {
    const secret = createHmac('sha256', this.options.previewSecret).update('storefront-previews').digest();
    return createHmac('sha256', secret).update(`preview:${store}:${commit}`).digest('base64url').slice(0, 32);
  }

  private verifyKey(store: string, commit: string, key: string): boolean {
    const expected = Buffer.from(this.previewKey(store, commit));
    const given = Buffer.from(key);
    return expected.length === given.length && timingSafeEqual(expected, given);
  }
}

/**
 * What a design's files are, as one key: the same files (whatever the design, branch or commit) give the same key, so
 * their preview is built once. The paths and each file's own hash, in path order.
 */
export function contentKey(files: Map<string, Buffer>): string {
  const hash = createHash('sha256');
  for (const path of [...files.keys()].sort()) hash.update(`${path}\0${createHash('sha256').update(files.get(path) as Buffer).digest('hex')}\n`);
  return hash.digest('hex');
}
