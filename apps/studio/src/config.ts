import path from 'node:path';

const repo = path.resolve(__dirname, '../../..');

export const config = {
  repo,
  port: Number(process.env.STUDIO_PORT ?? 3105),
  host: process.env.STUDIO_HOST ?? '0.0.0.0',
  redis: {
    host: process.env.REDIS_HOST ?? 'localhost',
    port: Number(process.env.REDIS_PORT ?? 6379),
    ...(process.env.REDIS_TLS === 'true' ? { tls: {} } : {}),
  },
  previewOrigin: process.env.STUDIO_PREVIEW_ORIGIN ?? 'http://preview.localhost:4300',
  previewSecret: process.env.STUDIO_PREVIEW_SECRET ?? '',
  previewParentOrigins: (process.env.STUDIO_PREVIEW_PARENT_ORIGINS ?? 'http://admin.localhost:4200,http://localhost:4200,http://localhost:5173')
    .split(',')
    .map(origin => origin.trim())
    .filter(Boolean),
  previewAckMs: Number(process.env.STUDIO_PREVIEW_ACK_MS ?? 5000),
  autoChecks: process.env.STUDIO_AUTO_CHECKS !== 'false',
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
  browsers: process.env.STUDIO_BROWSERS ?? 'local',
  browser: process.env.STUDIO_BROWSER ?? 'aws.browser.v1',
  npmRegistry: process.env.STUDIO_NPM_REGISTRY ?? 'http://host.docker.internal:4873',
  toolchainScripts: process.env.STUDIO_TOOLCHAIN_SCRIPTS ?? path.join(repo, 'tools/studio-toolchain'),
  templateDir: process.env.STUDIO_TEMPLATE_DIR ?? path.join(repo, 'templates/storefront'),
  sessionIdleMs: Number(process.env.STUDIO_SESSION_IDLE_MS ?? 15 * 60_000),
  sessionsPerStore: Number(process.env.STUDIO_SESSIONS_PER_STORE ?? 3),
  role: (process.env.STUDIO_ROLE ?? 'all') as 'api' | 'worker' | 'all',
  environment: process.env.STUDIO_ENVIRONMENT ?? 'local',
  metrics: process.env.STUDIO_METRICS ?? 'off',
  sandboxTps: Number(process.env.STUDIO_SANDBOX_TPS ?? 25),
  maxSessions: Number(process.env.STUDIO_MAX_SESSIONS ?? 950),
  maxBrowsers: Number(process.env.STUDIO_MAX_BROWSERS ?? 950),
  sessionWaitMs: Number(process.env.STUDIO_SESSION_WAIT_MS ?? 10 * 60_000),
  sessionPollMs: Number(process.env.STUDIO_SESSION_POLL_MS ?? 2000),
  buildMemoryMb: Number(process.env.STUDIO_BUILD_MEMORY_MB ?? 3072),
  checkConcurrency: Number(process.env.STUDIO_CHECK_CONCURRENCY ?? 8),
  kitUpgradeConcurrency: Number(process.env.STUDIO_KIT_UPGRADE_CONCURRENCY ?? 4),
  kitUpgradeSchedule: process.env.STUDIO_KIT_UPGRADE_SCHEDULE ?? '0 2 * * *',
  kitUpgradeSpreadMs: Number(process.env.STUDIO_KIT_UPGRADE_SPREAD_MS ?? 6 * 3600_000),
};
