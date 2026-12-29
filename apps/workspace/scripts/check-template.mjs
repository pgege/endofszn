import { spawn } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import AxeBuilder from '@axe-core/playwright';
import { chromium } from 'playwright-core';

const here = path.dirname(fileURLToPath(import.meta.url));
const template = path.resolve(here, '../../../templates/storefront');
const port = Number(process.env.CHECK_PORT ?? 5199);
const base = `http://127.0.0.1:${port}`;
const outDir = path.resolve(here, '../.data/template-check');
const VIEWPORTS = { phone: { width: 390, height: 844 }, desktop: { width: 1280, height: 900 } };

async function waitFor(url, timeoutMs = 60000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    try {
      const response = await fetch(url);
      if (response.ok) return;
    } catch {}
    await new Promise(resolve => setTimeout(resolve, 500));
  }
  throw new Error(`${url} did not answer within ${timeoutMs} ms`);
}

async function main() {
  const server = spawn('npx', ['react-router', 'dev', '--port', String(port), '--strictPort', '--host', '127.0.0.1'], {
    cwd: template,
    env: { ...process.env, STUDIO_BLOCKS: '1' },
    stdio: ['ignore', 'pipe', 'pipe'],
    // Its own process group: npx doesn't pass a signal on to the dev server under it (on Linux), which then keeps
    // this script's pipes open and the script (and CI) waiting forever. Stopping the group stops all of it.
    detached: true,
  });
  const stopServer = () => {
    try {
      process.kill(-server.pid, 'SIGTERM');
    } catch {
      // Already gone.
    }
    server.stdout.destroy();
    server.stderr.destroy();
  };
  let log = '';
  server.stdout.on('data', chunk => (log += chunk));
  server.stderr.on('data', chunk => (log += chunk));
  const failures = [];
  const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROMIUM_PATH || undefined });
  try {
    await waitFor(`${base}/studio/blocks`);
    await mkdir(outDir, { recursive: true });
    for (const [name, viewport] of Object.entries(VIEWPORTS)) {
      const context = await browser.newContext({ viewport, deviceScaleFactor: 1, isMobile: name === 'phone', hasTouch: name === 'phone' });
      const page = await context.newPage();
      const errors = [];
      page.on('pageerror', error => errors.push(error.message));
      page.on('console', message => message.type() === 'error' && errors.push(message.text()));
      await page.goto(`${base}/studio/blocks`, { waitUntil: 'networkidle' });
      const ready = await page.waitForSelector('[data-block="Hero"] h1', { timeout: 15000 }).catch(() => null);
      if (!ready) {
        await page.reload({ waitUntil: 'networkidle' });
        await page.waitForSelector('[data-block="Hero"] h1');
      }
      const blocks = await page.$$eval('[data-block]', nodes => nodes.map(node => ({ name: node.getAttribute('data-block'), height: node.getBoundingClientRect().height })));
      for (const block of blocks) if (block.height < 8) failures.push(`${name}: ${block.name} drew nothing`);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      if (overflow > 1) failures.push(`${name}: the page scrolls sideways by ${overflow}px`);
      const axe = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze();
      for (const violation of axe.violations.filter(entry => entry.impact === 'critical' || entry.impact === 'serious')) {
        failures.push(`${name}: ${violation.id} (${violation.impact}) on ${violation.nodes.map(node => node.target.join(' ')).slice(0, 3).join(', ')}`);
      }
      for (const error of errors.filter(message => !/Download the React DevTools|Failed to load resource/.test(message))) failures.push(`${name}: console error ${error}`);
      await page.screenshot({ path: path.join(outDir, `blocks-${name}.png`), fullPage: true });
      console.log(`${name}: ${blocks.length} blocks, ${axe.violations.length} accessibility findings in total`);
      await context.close();
    }
  } finally {
    await browser.close();
    stopServer();
  }
  await writeFile(path.join(outDir, 'dev-server.log'), log);
  if (failures.length) {
    console.error(`Template check failed:\n- ${failures.join('\n- ')}`);
    process.exitCode = 1;
  } else {
    console.log('Template check passed: every block draws on phone and desktop with no serious accessibility findings.');
  }
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
