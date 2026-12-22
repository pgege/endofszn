import { existsSync, readFileSync, watchFile } from 'node:fs';
import { parseEnv } from 'node:util';
import path from 'node:path';

const repo = path.resolve(__dirname, '../../..');

// STUDIO_WORKSPACES=e2b runs design sandboxes on an environment's E2B machine (dev's, locally), through the tunnel
// `yarn aws:sandbox dev tunnel` opens. It writes .env.sandbox.local: E2B's address and key, and that environment's
// CodeArtifact, the only registry its sandboxes can reach.
const sandboxEnv = path.join(repo, '.env.sandbox.local');
// On AWS the task definition sets E2B_API_URL and friends; the file is only for a laptop.
if (process.env.STUDIO_WORKSPACES === 'e2b' && !process.env.E2B_API_URL) {
  if (!existsSync(sandboxEnv)) throw new Error('STUDIO_WORKSPACES=e2b needs the sandbox tunnel: run `yarn aws:sandbox dev tunnel` first.');
  process.loadEnvFile(sandboxEnv);
  // The tunnel rewrites the file when it has to open a new Cloudflare tunnel (a new address): take it in, so
  // new commands and sandboxes use it without restarting the studio.
  watchFile(sandboxEnv, { interval: 2000 }, () => {
    try {
      Object.assign(process.env, parseEnv(readFileSync(sandboxEnv, 'utf8')));
      console.log('studio: took in the new sandbox addresses from .env.sandbox.local');
    } catch {
      // Mid-write or removed: the next change brings it.
    }
  });
}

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
  // The `studio` program inside sandboxes calls this studio back; Docker sandboxes reach the laptop directly (E2B's
  // come through the tunnel, from .env.sandbox.local).
  ...((process.env.STUDIO_WORKSPACES ?? 'docker') === 'docker' ? { STUDIO_SANDBOX_URL: 'http://host.docker.internal:3105' } : {}),
  ...(process.env.STOREFRONT_URL_TEMPLATE ? { STUDIO_SITE_URL_TEMPLATE: process.env.STOREFRONT_URL_TEMPLATE } : {}),
};

for (const [name, value] of Object.entries(defaults)) process.env[name] ??= value;
