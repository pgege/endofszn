import path from 'node:path';

const repo = path.resolve(__dirname, '../../..');

export const config = {
  repo,
  port: Number(process.env.STUDIO_PORT ?? 3105),
  host: process.env.STUDIO_HOST ?? '0.0.0.0',
  redisUrl: process.env.REDIS_URL ?? 'redis://localhost:6379',
  internalKey: process.env.COMMERCE_INTERNAL_KEY ?? '',
  commerceUrl: process.env.COMMERCE_INTERNAL_URL ?? 'http://localhost:3101',
  sandboxCommerceUrl: process.env.STUDIO_SANDBOX_COMMERCE_URL ?? 'http://host.docker.internal:3101',
  assetOrigin: process.env.STUDIO_ASSET_ORIGIN ?? '',
  storage: process.env.STUDIO_STORAGE ?? 'local',
  storageDir: process.env.STUDIO_STORAGE_DIR ?? path.join(repo, 'apps/studio/static/storage'),
  bucket: process.env.STUDIO_BUCKET ?? '',
  region: process.env.AWS_REGION ?? 'us-east-1',
  workspaces: process.env.STUDIO_WORKSPACES ?? 'docker',
  sandboxImage: process.env.STUDIO_SANDBOX_IMAGE ?? 'endofszn/studio-sandbox:local',
  codeInterpreter: process.env.STUDIO_CODE_INTERPRETER ?? 'aws.codeinterpreter.v1',
  npmRegistry: process.env.STUDIO_NPM_REGISTRY ?? 'http://host.docker.internal:4873',
  toolchainScripts: process.env.STUDIO_TOOLCHAIN_SCRIPTS ?? path.join(repo, 'tools/studio-toolchain'),
  templateDir: process.env.STUDIO_TEMPLATE_DIR ?? path.join(repo, 'templates/storefront'),
  sessionIdleMs: Number(process.env.STUDIO_SESSION_IDLE_MS ?? 15 * 60_000),
  sessionsPerStore: Number(process.env.STUDIO_SESSIONS_PER_STORE ?? 3),
};
