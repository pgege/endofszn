import path from 'node:path';

/** The repository root, from src/designs/storefront or dist/designs/storefront (local development only). */
const repo = path.resolve(__dirname, '../../../../..');

const list = (value: string) =>
  value
    .split(',')
    .map(entry => entry.trim())
    .filter(Boolean);

/**
 * Everything the storefront module needs to know about where it runs. `storefrontOptionsFromEnv()` reads it from the
 * environment, under the names apps/studio used, so the AWS task definition can carry the studio's values over.
 */
export interface StorefrontOptions {
  /** The brand id the kit uses in its config meta (`<brandId>-config`). STUDIO_BRAND_ID; `endofszn`. */
  brandId: string;
  /** The storefront kit's package, whose version decides whether a missing canonical URL is a problem. STUDIO_KIT_PACKAGE. */
  kitPackage: string;
  /** Where builds run: WORKSPACE_PROVIDER (`docker` | `e2b`, like the computers), STUDIO_SANDBOX_IMAGE, STUDIO_E2B_TEMPLATE, STUDIO_E2B_ALLOW_OUT, E2B_DOMAIN. */
  sandbox: { kind: 'docker'; image: string } | { kind: 'e2b'; template: string; allowOut: string[]; domain?: string };
  /** The npm registry sandboxes install from (Verdaccio locally, CodeArtifact on AWS). STUDIO_NPM_REGISTRY, STUDIO_REGISTRY_SCOPES. */
  registry: { url: string; scopes: string[]; codeArtifact?: { domain: string; owner?: string; region: string } };
  /** Memory for a build's node process. STUDIO_BUILD_MEMORY_MB. */
  buildMemoryMb: number;
  /** Where the Shop API is from inside a sandbox, for rendering pages at build time. STUDIO_SANDBOX_COMMERCE_URL. */
  sandboxCommerceUrl: string;
  /** Where store pictures come from, when not the site itself. STUDIO_ASSET_ORIGIN. */
  assetOrigin: string;
  /** EndofSzn's checkout page, which store designs link to. CHECKOUT_ORIGIN. */
  checkoutOrigin: string;
  /**
   * Built storefronts: live deployments under `d/<store>/<deployment>/` (the web bucket the edge serves) and previews
   * under `p/<store>/<commit>/`. STUDIO_DEPLOY_STORAGE (`local` | `s3`), STUDIO_DEPLOY_DIR, STUDIO_DEPLOY_BUCKET.
   */
  deployStorage: { kind: 'local'; dir: string } | { kind: 's3'; bucket: string; region: string };
  /** Packed node_modules by lockfile, so a build only installs once per lockfile. STUDIO_STORAGE, STUDIO_STORAGE_DIR, STUDIO_BUCKET. */
  cacheStorage: { kind: 'local'; dir: string } | { kind: 's3'; bucket: string; region: string };
  /** The routing store the edge reads. STUDIO_ROUTING_STORE_ARN (the KeyValueStore) or else STUDIO_ROUTING_FILE. */
  routing: { kind: 'file'; file: string } | { kind: 'kvs'; arn: string };
  /** A store's live address; `{address}` is the first label of its storefront URL. STUDIO_LIVE_URL_TEMPLATE. */
  liveUrlTemplate: string;
  /** The origin previews are served on (the preview host on AWS; this service locally). WORKSPACE_PREVIEW_ORIGIN. */
  previewOrigin: string;
  /** Signs preview links. STUDIO_PREVIEW_SECRET, else derived from COMMERCE_INTERNAL_KEY. */
  previewSecret: string;
  /** A Chrome DevTools endpoint for page checks; without one, Playwright's Chromium starts in this process. WORKSPACE_BROWSER_CDP. */
  browserEndpoint?: string;
  /**
   * The local edge, for `yarn dev`: live sites by host, routed by edge.yaml's own router, with platform paths sent on
   * to the web app. Off on AWS, where CloudFront is the edge. STUDIO_LOCAL_EDGE_UPSTREAM, STUDIO_LOCAL_EDGE_PLATFORM_PATHS.
   */
  localEdge?: { edgeTemplate: string; upstream: string; platformPaths: RegExp };
}

/** The settings from the environment, with local development's defaults. */
export function storefrontOptionsFromEnv(env: NodeJS.ProcessEnv = process.env): StorefrontOptions {
  const region = env.AWS_REGION ?? 'us-east-1';
  const local = (env.STUDIO_ENVIRONMENT ?? 'local') === 'local';
  return {
    brandId: env.STUDIO_BRAND_ID ?? 'endofszn',
    kitPackage: env.STUDIO_KIT_PACKAGE ?? '@endofszn/storefront-kit',
    sandbox:
      (env.WORKSPACE_PROVIDER ?? 'docker') === 'e2b'
        ? { kind: 'e2b', template: env.STUDIO_E2B_TEMPLATE ?? 'kaboo-studio-sandbox', allowOut: list(env.STUDIO_E2B_ALLOW_OUT ?? ''), domain: env.E2B_DOMAIN || undefined }
        : { kind: 'docker', image: env.STUDIO_SANDBOX_IMAGE ?? 'endofszn/studio-sandbox:local' },
    registry: {
      url: env.STUDIO_NPM_REGISTRY ?? 'http://host.docker.internal:4873',
      scopes: list(env.STUDIO_REGISTRY_SCOPES ?? '@endofszn'),
      ...(env.STUDIO_CODEARTIFACT_DOMAIN
        ? { codeArtifact: { domain: env.STUDIO_CODEARTIFACT_DOMAIN, owner: env.STUDIO_CODEARTIFACT_OWNER || undefined, region: env.STUDIO_CODEARTIFACT_REGION ?? region } }
        : {}),
    },
    buildMemoryMb: Number(env.STUDIO_BUILD_MEMORY_MB ?? 3072),
    sandboxCommerceUrl: (env.STUDIO_SANDBOX_COMMERCE_URL ?? 'http://host.docker.internal:3101').replace(/\/+$/, ''),
    assetOrigin: env.STUDIO_ASSET_ORIGIN ?? '',
    checkoutOrigin: (env.CHECKOUT_ORIGIN ?? 'http://checkout.localhost:4210').replace(/\/+$/, ''),
    deployStorage:
      env.STUDIO_DEPLOY_STORAGE === 's3'
        ? { kind: 's3', bucket: env.STUDIO_DEPLOY_BUCKET ?? '', region }
        : { kind: 'local', dir: env.STUDIO_DEPLOY_DIR ?? path.join(repo, 'apps/studio/static/web') },
    cacheStorage:
      env.STUDIO_STORAGE === 's3' ? { kind: 's3', bucket: env.STUDIO_BUCKET ?? '', region } : { kind: 'local', dir: env.STUDIO_STORAGE_DIR ?? path.join(repo, 'apps/studio/static/storage') },
    routing: env.STUDIO_ROUTING_STORE_ARN ? { kind: 'kvs', arn: env.STUDIO_ROUTING_STORE_ARN } : { kind: 'file', file: env.STUDIO_ROUTING_FILE ?? path.join(repo, 'apps/studio/static/edge/routing.json') },
    liveUrlTemplate: env.STUDIO_LIVE_URL_TEMPLATE ?? 'http://{address}.localhost:4400',
    previewOrigin: (env.WORKSPACE_PREVIEW_ORIGIN ?? `http://localhost:${env.WORKSPACE_PORT ?? 3106}`).replace(/\/+$/, ''),
    previewSecret: env.STUDIO_PREVIEW_SECRET || env.COMMERCE_INTERNAL_KEY || '',
    browserEndpoint: env.WORKSPACE_BROWSER_CDP || undefined,
    ...(local
      ? {
          localEdge: {
            edgeTemplate: env.STUDIO_EDGE_TEMPLATE ?? path.join(repo, 'infrastructure/cloudformation/edge.yaml'),
            upstream: env.STUDIO_LOCAL_EDGE_UPSTREAM ?? 'http://localhost:4210',
            platformPaths: new RegExp(env.STUDIO_LOCAL_EDGE_PLATFORM_PATHS ?? '^/(shop-api|admin-api|media/|api/|dashboard)'),
          },
        }
      : {}),
  };
}
