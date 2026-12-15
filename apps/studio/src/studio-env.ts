import path from 'node:path';

const repo = path.resolve(__dirname, '../../..');

const defaults: Record<string, string> = {
  STUDIO_BRAND_ID: 'endofszn',
  STUDIO_BRAND_NAME: 'EndofSzn',
  STUDIO_TEMPLATE_NAME: 'storefront',
  STUDIO_TEMPLATE_DIR: path.join(repo, 'templates/storefront'),
  STUDIO_KIT_PACKAGE: '@endofszn/storefront-kit',
  STUDIO_KIT_LABEL: 'the storefront kit',
  STUDIO_TEMPLATE_CHECKS: 'npm run typecheck && npm run lint && STUDIO_PRERENDER=sample npm run build',
  STUDIO_REGISTRY_SCOPES: '@endofszn',
  STUDIO_SANDBOX_IMAGE: 'endofszn/studio-sandbox:local',
  STUDIO_PREVIEW_ORIGIN: 'http://preview.localhost:4310',
  STUDIO_PREVIEW_PARENT_ORIGINS: 'http://admin.localhost:4210,http://localhost:4210,http://localhost:4211',
  STUDIO_LOCAL_EDGE_PLATFORM_PATHS: '^/(shop-api|admin-api|media/|api/|dashboard)',
  // The local edge (4400) sends the standard storefront and platform paths to web, which runs on 4210.
  STUDIO_LOCAL_EDGE_UPSTREAM: 'http://localhost:4210',
  ...(process.env.STOREFRONT_URL_TEMPLATE ? { STUDIO_SITE_URL_TEMPLATE: process.env.STOREFRONT_URL_TEMPLATE } : {}),
};

for (const [name, value] of Object.entries(defaults)) process.env[name] ??= value;
