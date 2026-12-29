#!/usr/bin/env node
import { execFile } from 'node:child_process';
import { existsSync, statSync } from 'node:fs';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { chromium } from 'playwright-core';

const run = promisify(execFile);
const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, '../../..');
const options = Object.fromEntries(
  process.argv.slice(2).map(arg => {
    const [key, ...value] = arg.replace(/^--/, '').split('=');
    return [key, value.length ? value.join('=') : 'true'];
  }),
);
const template = path.join(repo, 'templates/storefront');
const kit = path.join(repo, 'libs/storefront-kit');
const registry = options.registry ?? 'http://localhost:4873';
const commerce = options.commerce ?? 'http://localhost:3101';
const results = [];

async function step(name, work) {
  const started = performance.now();
  process.stderr.write(`→ ${name}\n`);
  try {
    const detail = await work();
    results.push({ name, ok: true, ms: Math.round(performance.now() - started), ...(detail ? { detail } : {}) });
  } catch (error) {
    results.push({ name, ok: false, ms: Math.round(performance.now() - started), error: String(error.stderr || error.stdout || error.message).slice(-3000) });
    throw error;
  }
}

const npm = (args, env = {}) => run('npm', args, { cwd: template, env: { ...process.env, ...env }, maxBuffer: 64 * 1024 * 1024 });

async function storeEnv() {
  if (!options.store) return null;
  const response = await fetch(`${commerce}/api/commerce/storefront?store=${encodeURIComponent(options.store)}`);
  if (!response.ok) throw new Error(`The seeded store ${options.store} is not reachable at ${commerce} (${response.status})`);
  const store = await response.json();
  return {
    ENDOFSZN_STORE: store.code,
    ENDOFSZN_CHANNEL_TOKEN: store.token,
    ENDOFSZN_STORE_NAME: store.name,
    ENDOFSZN_CURRENCY: store.currencyCode,
    ENDOFSZN_SHOP_API: `${commerce}/shop-api`,
  };
}

function serve(dir) {
  const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.data': 'text/x-script' };
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://local');
    if (url.pathname.startsWith('/shop-api')) {
      const upstream = http.request(`${commerce}${url.pathname}${url.search}`, { method: req.method, headers: { ...req.headers, host: new URL(commerce).host } }, response => {
        res.writeHead(response.statusCode ?? 502, response.headers);
        response.pipe(res);
      });
      upstream.on('error', () => res.writeHead(502).end());
      req.pipe(upstream);
      return;
    }
    const candidates = [url.pathname, path.join(url.pathname, 'index.html'), '/__spa-fallback.html', '/index.html'];
    for (const candidate of candidates) {
      const file = path.join(dir, path.normalize(candidate));
      if (file.startsWith(dir) && existsSync(file) && !statSync(file).isDirectory()) {
        res.writeHead(200, { 'content-type': types[path.extname(file)] ?? 'application/octet-stream' });
        res.end(await readFile(file));
        return;
      }
    }
    res.writeHead(404).end();
  });
  return new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve(server)));
}

try {
  await step('kit: build and unit tests', () => run('yarn', ['workspace', '@endofszn/storefront-kit', 'test'], { cwd: repo }).then(() => undefined));
  await step('template: install from the registry', () => npm(['ci', `--@endofszn:registry=${registry}`, '--no-audit', '--no-fund', '--loglevel=error']).then(() => undefined));
  await step('template: the kit from this commit', async () => {
    const work = await mkdtemp(path.join(os.tmpdir(), 'kit-pack-'));
    try {
      await run('yarn', ['workspace', '@endofszn/storefront-kit', 'build'], { cwd: repo });
      const { stdout } = await run('npm', ['pack', '--pack-destination', work], { cwd: kit });
      const tarball = path.join(work, stdout.trim().split('\n').pop());
      const target = path.join(template, 'node_modules/@endofszn/storefront-kit');
      await rm(target, { recursive: true, force: true });
      await run('mkdir', ['-p', target]);
      await run('tar', ['-xzf', tarball, '-C', target, '--strip-components=1']);
    } finally {
      await rm(work, { recursive: true, force: true });
    }
  });
  await step('template: typecheck', () => npm(['run', 'typecheck']).then(() => undefined));
  await step('template: lint', () => npm(['run', 'lint']).then(() => undefined));
  const env = await storeEnv();
  let pages = [];
  if (env) {
    await step(`template: prerendered build against ${options.store}`, async () => {
      await rm(path.join(template, 'build'), { recursive: true, force: true });
      await npm(['run', 'build'], { ...env, NODE_ENV: 'production' });
      const client = path.join(template, 'build/client');
      const products = existsSync(path.join(client, 'products')) ? await readdir(path.join(client, 'products')) : [];
      if (!existsSync(path.join(client, 'index.html')) || !products.length) throw new Error('The build did not prerender the home page and products');
      pages = ['/', `/products/${products[0]}`, '/cart'];
      return { products: products.length };
    });
    await step('smoke: the built storefront in Chromium', async () => {
      const server = await serve(path.join(template, 'build/client'));
      const browser = await chromium.launch();
      try {
        const page = await browser.newPage();
        const errors = [];
        page.on('pageerror', error => errors.push(error.message));
        page.on('console', message => message.type() === 'error' && !/Failed to load resource/.test(message.text()) && errors.push(message.text()));
        for (const route of pages) {
          await page.goto(`http://127.0.0.1:${server.address().port}${route}`, { waitUntil: 'networkidle' });
          if (route !== '/cart' && !(await page.locator('h1').count())) throw new Error(`${route} has no heading`);
        }
        if (errors.length) throw new Error(`Errors in the page: ${errors.slice(0, 5).join(' | ')}`);
        return { pages };
      } finally {
        await browser.close();
        server.close();
      }
    });
  } else {
    results.push({ name: 'template: prerendered build', ok: true, skipped: 'Pass --store=<seeded store> to build against commerce' });
  }
  await step('smoke: every block on phone and desktop with accessibility checks', () => run('node', [path.join(repo, 'apps/workspace/scripts/check-template.mjs')], { cwd: repo, maxBuffer: 64 * 1024 * 1024, timeout: 5 * 60_000, killSignal: 'SIGKILL' }).then(() => undefined));
  process.stdout.write(`${JSON.stringify({ ok: true, results }, null, 2)}\n`);
} catch {
  process.stdout.write(`${JSON.stringify({ ok: false, results }, null, 2)}\n`);
  process.exitCode = 1;
}
