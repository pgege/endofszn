import path from 'node:path';

/** The repository root, from src/designs/storefront or dist/designs/storefront (local development only). */
const repo = path.resolve(__dirname, '../../../../..');
/** Local builds, caches and the edge's routing, beside the git repositories (apps/workspace/.data). */
const data = path.join(repo, 'apps/workspace/.data/storefront');

const list = (value: string) =>
  value
    .split(',')
    .map(entry => entry.trim())
    .filter(Boolean);

/**
 * Everything the storefront module needs to know about where it runs. `storefrontOptionsFromEnv()` reads it from the
 * environment (STOREFRONT_*), with local development's defaults.
 */
export interface StorefrontOptions {
  /** The brand id the kit uses in its config meta (`<brandId>-config`). STOREFRONT_BRAND_ID; `endofszn`. */
  brandId: string;
  /** The storefront kit's package, whose version decides whether a missing canonical URL is a problem. STOREFRONT_KIT_PACKAGE. */
  kitPackage: string;
  /** Where builds run: WORKSPACE_PROVIDER (`docker` | `e2b`, like the computers), STOREFRONT_SANDBOX_IMAGE, STOREFRONT_E2B_TEMPLATE, STOREFRONT_E2B_ALLOW_OUT, E2B_DOMAIN. */
  sandbox: { kind: 'docker'; image: string } | { kind: 'e2b'; template: string; allowOut: string[]; domain?: string };
  /** The npm registry sandboxes install from (Verdaccio locally, CodeArtifact on AWS). STOREFRONT_NPM_REGISTRY, STOREFRONT_REGISTRY_SCOPES. */
  registry: { url: string; scopes: string[]; codeArtifact?: { domain: string; owner?: string; region: string } };
  /** Memory for a build's node process. STOREFRONT_BUILD_MEMORY_MB. */
  buildMemoryMb: number;
  /** Where the Shop API is from inside a sandbox, for rendering pages at build time. STOREFRONT_SANDBOX_COMMERCE_URL. */
  sandboxCommerceUrl: string;
  /** Where store pictures come from, when not the site itself. STOREFRONT_ASSET_ORIGIN. */
  assetOrigin: string;
  /** EndofSzn's checkout page, which store designs link to. CHECKOUT_ORIGIN. */
  checkoutOrigin: string;
  /**
   * Built storefronts: live deployments under `d/<store>/<deployment>/` (the web bucket the edge serves) and previews
   * under `p/<store>/<commit>/`. STOREFRONT_DEPLOY_STORAGE (`local` | `s3`), STOREFRONT_DEPLOY_DIR, STOREFRONT_DEPLOY_BUCKET.
   */
  deployStorage: { kind: 'local'; dir: string } | { kind: 's3'; bucket: string; region: string };
  /** Packed node_modules by lockfile, so a build only installs once per lockfile. STOREFRONT_STORAGE, STOREFRONT_STORAGE_DIR, STOREFRONT_BUCKET. */
  cacheStorage: { kind: 'local'; dir: string } | { kind: 's3'; bucket: string; region: string };
  /** The routing store the edge reads. STOREFRONT_ROUTING_STORE_ARN (the KeyValueStore) or else STOREFRONT_ROUTING_FILE. */
  routing: { kind: 'file'; file: string } | { kind: 'kvs'; arn: string };
  /** A store's live address; `{address}` is the first label of its storefront URL. STOREFRONT_LIVE_URL_TEMPLATE. */
  liveUrlTemplate: string;
  /** The origin previews are served on (the preview host on AWS; this service locally). WORKSPACE_PREVIEW_ORIGIN. */
  previewOrigin: string;
  /** Signs preview links. STOREFRONT_PREVIEW_SECRET, else derived from COMMERCE_INTERNAL_KEY. */
  previewSecret: string;
  /** A Chrome DevTools endpoint for page checks; without one, Playwright's Chromium starts in this process. WORKSPACE_BROWSER_CDP. */
  browserEndpoint?: string;
  /**
   * The local edge, for `yarn dev`: live sites by host on their own port, routed by edge.yaml's own router, with
   * platform paths and stores without a design sent on to the web app. On only when STOREFRONT_LOCAL_EDGE_PORT is set
   * (AWS has CloudFront). STOREFRONT_LOCAL_EDGE_UPSTREAM, STOREFRONT_LOCAL_EDGE_PLATFORM_PATHS, STOREFRONT_EDGE_TEMPLATE.
   */
  localEdge?: { port: number; edgeTemplate: string; upstream: string; platformPaths: RegExp };
}

/** The settings from the environment, with local development's defaults. */
export function storefrontOptionsFromEnv(env: NodeJS.ProcessEnv = process.env): StorefrontOptions {
  const region = env.AWS_REGION ?? 'us-east-1';
  const edgePort = Number(env.STOREFRONT_LOCAL_EDGE_PORT ?? 0);
  return {
    brandId: env.STOREFRONT_BRAND_ID ?? 'endofszn',
    kitPackage: env.STOREFRONT_KIT_PACKAGE ?? '@endofszn/storefront-kit',
    sandbox:
      (env.WORKSPACE_PROVIDER ?? 'docker') === 'e2b'
        ? { kind: 'e2b', template: env.STOREFRONT_E2B_TEMPLATE ?? 'kaboo-studio-sandbox', allowOut: list(env.STOREFRONT_E2B_ALLOW_OUT ?? ''), domain: env.E2B_DOMAIN || undefined }
        : { kind: 'docker', image: env.STOREFRONT_SANDBOX_IMAGE ?? 'endofszn/studio-sandbox:local' },
    registry: {
      url: env.STOREFRONT_NPM_REGISTRY ?? 'http://host.docker.internal:4873',
      scopes: list(env.STOREFRONT_REGISTRY_SCOPES ?? '@endofszn'),
      ...(env.STOREFRONT_CODEARTIFACT_DOMAIN
        ? { codeArtifact: { domain: env.STOREFRONT_CODEARTIFACT_DOMAIN, owner: env.STOREFRONT_CODEARTIFACT_OWNER || undefined, region: env.STOREFRONT_CODEARTIFACT_REGION ?? region } }
        : {}),
    },
    buildMemoryMb: Number(env.STOREFRONT_BUILD_MEMORY_MB ?? 3072),
    sandboxCommerceUrl: (env.STOREFRONT_SANDBOX_COMMERCE_URL ?? 'http://host.docker.internal:3101').replace(/\/+$/, ''),
    assetOrigin: env.STOREFRONT_ASSET_ORIGIN ?? '',
    checkoutOrigin: (env.CHECKOUT_ORIGIN ?? 'http://checkout.localhost:4210').replace(/\/+$/, ''),
    deployStorage:
      env.STOREFRONT_DEPLOY_STORAGE === 's3'
        ? { kind: 's3', bucket: env.STOREFRONT_DEPLOY_BUCKET ?? '', region }
        : { kind: 'local', dir: env.STOREFRONT_DEPLOY_DIR ?? path.join(data, 'web') },
    cacheStorage:
      env.STOREFRONT_STORAGE === 's3' ? { kind: 's3', bucket: env.STOREFRONT_BUCKET ?? '', region } : { kind: 'local', dir: env.STOREFRONT_STORAGE_DIR ?? path.join(data, 'cache') },
    routing: env.STOREFRONT_ROUTING_STORE_ARN ? { kind: 'kvs', arn: env.STOREFRONT_ROUTING_STORE_ARN } : { kind: 'file', file: env.STOREFRONT_ROUTING_FILE ?? path.join(data, 'routing.json') },
    liveUrlTemplate: env.STOREFRONT_LIVE_URL_TEMPLATE ?? 'http://{address}.localhost:4400',
    previewOrigin: (env.WORKSPACE_PREVIEW_ORIGIN ?? `http://localhost:${env.WORKSPACE_PORT ?? 3106}`).replace(/\/+$/, ''),
    previewSecret: env.STOREFRONT_PREVIEW_SECRET || env.COMMERCE_INTERNAL_KEY || '',
    browserEndpoint: env.WORKSPACE_BROWSER_CDP || undefined,
    ...(edgePort
      ? {
          localEdge: {
            port: edgePort,
            edgeTemplate: env.STOREFRONT_EDGE_TEMPLATE ?? path.join(repo, 'infrastructure/cloudformation/edge.yaml'),
            upstream: env.STOREFRONT_LOCAL_EDGE_UPSTREAM ?? 'http://localhost:4210',
            platformPaths: new RegExp(env.STOREFRONT_LOCAL_EDGE_PLATFORM_PATHS ?? '^/(shop-api|admin-api|media/|api/|dashboard)'),
          },
        }
      : {}),
  };
}
