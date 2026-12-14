import { spawn } from 'node:child_process';
import { cpSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const studio = path.dirname(createRequire(import.meta.url).resolve('@pgege/kaboo-studio/package.json'));

if (process.argv[2] === 'build') {
  rmSync(path.join(root, 'dist'), { recursive: true, force: true });
  cpSync(path.join(studio, 'dist/preview'), path.join(root, 'dist'), { recursive: true });
} else {
  const commerce = process.env.COMMERCE_URL ?? 'http://localhost:3101';
  const proxy = process.env.PREVIEW_PROXY ?? ['/shop-api', '/media', '/assets'].map(route => `${route}=${commerce}`).join(',');
  const vite = spawn('yarn', ['vite', '--config', path.join(studio, 'preview/vite.config.ts'), path.join(studio, 'preview')], {
    cwd: root,
    stdio: 'inherit',
    env: { ...process.env, PREVIEW_PROXY: proxy, PREVIEW_PORT: process.env.PREVIEW_PORT ?? '4310' },
  });
  vite.on('exit', code => process.exit(code ?? 0));
}
