import AxeBuilder from '@axe-core/playwright';
import { Injectable, OnModuleDestroy } from '@nestjs/common';
import { Browser, BrowserContext, chromium, Page } from 'playwright-core';
import { logLine } from '../logging';

export type Device = 'desktop' | 'mobile';

export class ReviewInputError extends Error {}

export const BUDGETS = { lcpMs: 2500, cls: 0.1, tbtMs: 200 } as const;

const DEVICES = {
  desktop: { viewport: { width: 1366, height: 900 }, deviceScaleFactor: 1, isMobile: false, hasTouch: false },
  mobile: {
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
    userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1',
  },
} as const;

const VITALS = `(() => {
  const v = (window.__endofsznVitals = { lcp: 0, cls: 0, fcp: 0, longTasks: [] });
  let session = 0, first = 0, last = 0;
  const watch = (type, fn) => { try { new PerformanceObserver(list => list.getEntries().forEach(fn)).observe({ type, buffered: true }); } catch {} };
  watch('largest-contentful-paint', e => { v.lcp = Math.max(v.lcp, e.startTime); });
  watch('paint', e => { if (e.name === 'first-contentful-paint') v.fcp = e.startTime; });
  watch('longtask', e => { v.longTasks.push([e.startTime, e.duration]); });
  watch('layout-shift', e => {
    if (e.hadRecentInput) return;
    if (e.startTime - last > 1000 || e.startTime - first > 5000) { session = 0; first = e.startTime; }
    session += e.value; last = e.startTime; v.cls = Math.max(v.cls, session);
  });
})()`;

const WCAG_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

export interface AccessibilityIssue {
  rule: string;
  impact: string | null;
  help: string;
  wcag: string[];
  count: number;
  examples: string[];
}

export interface DeviceAudit {
  device: Device;
  status: number | null;
  notFound: boolean;
  accessibility: AccessibilityIssue[];
  performance: {
    lcpMs: number;
    cls: number;
    tbtMs: number;
    loadMs: number;
    requests: number;
    transferKb: number;
    withinBudget: Record<keyof typeof BUDGETS, boolean>;
  };
}

export interface PageAudit {
  url: string;
  conditions: string;
  devices: DeviceAudit[];
  links: { checked: number; broken: Array<{ href: string; reason: string }> };
}

const STORE_HOST_PART = '[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?';

function storefrontPattern(): { protocol: string; host: RegExp } {
  const template = new URL((process.env.STOREFRONT_URL_TEMPLATE ?? 'http://{code}.localhost:4200').replace('{code}', 'storecode'));
  const [before, after] = template.host.split('storecode');
  const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return { protocol: template.protocol, host: new RegExp(`^${escape(before)}${STORE_HOST_PART}${escape(after)}$`) };
}

export function storefrontUrl(input: string): URL {
  let url: URL;
  try {
    url = new URL(input);
  } catch {
    throw new ReviewInputError('Use the full storefront address, such as storeProfile.storefrontUrl or a design preview link');
  }
  const pattern = storefrontPattern();
  if (url.protocol !== pattern.protocol || !pattern.host.test(url.host) || url.username || url.password) {
    throw new ReviewInputError('Only EndofSzn storefront addresses can be reviewed');
  }
  url.hash = '';
  return url;
}

function sleep(ms: number) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

@Injectable()
export class PageReviewService implements OnModuleDestroy {
  private browserPromise?: Promise<Browser>;
  private running = 0;
  private readonly waiting: Array<() => void> = [];
  private readonly throttle = process.env.REVIEW_THROTTLE ? process.env.REVIEW_THROTTLE === 'true' : process.env.NODE_ENV === 'production';

  async onModuleDestroy() {
    if (this.browserPromise) await (await this.browserPromise).close().catch(() => undefined);
  }

  async audit(input: string, devices: Device[]): Promise<PageAudit> {
    const url = storefrontUrl(input);
    return this.limited(async () => {
      const results: DeviceAudit[] = [];
      let hrefs: string[] = [];
      for (const device of devices) {
        const { audit, links } = await this.withPage(device, page => this.auditPage(page, url, device));
        results.push(audit);
        if (!hrefs.length) hrefs = links;
      }
      return {
        url: url.toString(),
        conditions: this.throttle
          ? 'Lab: phone with 4x slower CPU and a slow 4G connection (150 ms, 1.6 Mbps); desktop unthrottled'
          : 'Lab, unthrottled (local development): the timings are indicative only',
        devices: results,
        links: await this.checkLinks(url, hrefs),
      };
    });
  }

  async capture(input: string, devices: Device[]): Promise<Array<{ device: Device; jpeg: Buffer; height: number }>> {
    const url = storefrontUrl(input);
    return this.limited(async () => {
      const shots = [];
      for (const device of devices) {
        shots.push(
          await this.withPage(device, async page => {
            await this.load(page, url);
            const height = Math.min(await page.evaluate(() => document.documentElement.scrollHeight), device === 'mobile' ? 2600 : 2400);
            const jpeg = await page.screenshot({
              type: 'jpeg',
              quality: 70,
              scale: 'css',
              clip: { x: 0, y: 0, width: DEVICES[device].viewport.width, height },
            });
            return { device, jpeg, height };
          }),
        );
      }
      return shots;
    });
  }

  private async limited<T>(work: () => Promise<T>): Promise<T> {
    while (this.running >= 2) {
      await new Promise<void>(resolve => this.waiting.push(resolve));
    }
    this.running++;
    try {
      return await work();
    } finally {
      this.running--;
      this.waiting.shift()?.();
    }
  }

  private browser(): Promise<Browser> {
    this.browserPromise ??= chromium.launch({ headless: true, executablePath: process.env.CHROMIUM_PATH || undefined }).catch(error => {
      this.browserPromise = undefined;
      throw error;
    });
    return this.browserPromise;
  }

  private async withPage<T>(device: Device, work: (page: Page) => Promise<T>): Promise<T> {
    const browser = await this.browser();
    const context: BrowserContext = await browser.newContext({ ...DEVICES[device], locale: 'en-US', colorScheme: 'light', serviceWorkers: 'block' });
    try {
      await context.addInitScript(VITALS);
      const page = await context.newPage();
      page.setDefaultTimeout(20_000);
      if (device === 'mobile' && this.throttle) {
        const cdp = await context.newCDPSession(page);
        await cdp.send('Network.enable');
        await cdp.send('Network.emulateNetworkConditions', {
          offline: false,
          latency: 150,
          downloadThroughput: (1.6 * 1024 * 1024) / 8,
          uploadThroughput: (750 * 1024) / 8,
        });
        await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
      }
      return await work(page);
    } finally {
      await context.close().catch(() => undefined);
    }
  }

  private async load(page: Page, url: URL): Promise<number | null> {
    const response = await page.goto(url.toString(), { waitUntil: 'load', timeout: 45_000 });
    await page.waitForLoadState('networkidle', { timeout: 15_000 }).catch(() => undefined);
    await sleep(1000);
    return response?.status() ?? null;
  }

  private async auditPage(page: Page, url: URL, device: Device): Promise<{ audit: DeviceAudit; links: string[] }> {
    const started = Date.now();
    const status = await this.load(page, url);
    const loadMs = Date.now() - started;
    const vitals = await page.evaluate(() => {
      const v = (window as unknown as { __endofsznVitals?: { lcp: number; cls: number; fcp: number; longTasks: Array<[number, number]> } }).__endofsznVitals;
      const resources = performance.getEntriesByType('resource') as PerformanceResourceTiming[];
      return {
        lcp: v?.lcp ?? 0,
        cls: v?.cls ?? 0,
        tbt: (v?.longTasks ?? []).filter(([start]) => start >= (v?.fcp ?? 0)).reduce((sum, [, duration]) => sum + Math.max(0, duration - 50), 0),
        requests: resources.length,
        transfer: resources.reduce((sum, resource) => sum + (resource.transferSize || 0), 0),
      };
    });
    const notFound = (await page.locator('[data-not-found]').count()) > 0;
    const axe = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();
    const links = await page.$$eval('a[href]', anchors => anchors.map(anchor => anchor.getAttribute('href') ?? ''));
    const timings = {
      lcpMs: Math.round(vitals.lcp),
      cls: Math.round(vitals.cls * 1000) / 1000,
      tbtMs: Math.round(vitals.tbt),
      loadMs,
      requests: vitals.requests,
      transferKb: Math.round(vitals.transfer / 1024),
    };
    logLine('info', { context: 'review', event: 'page.audited', message: `Audited ${url.pathname} (${device})`, device, ...timings });
    return {
      audit: {
        device,
        status,
        notFound,
        accessibility: axe.violations.map(violation => ({
          rule: violation.id,
          impact: violation.impact ?? null,
          help: violation.help,
          wcag: violation.tags.filter(tag => /^wcag\d/.test(tag)),
          count: violation.nodes.length,
          examples: violation.nodes
            .slice(0, 3)
            .map(node => node.target.join(' '))
            .filter(Boolean),
        })),
        performance: {
          ...timings,
          withinBudget: { lcpMs: timings.lcpMs <= BUDGETS.lcpMs, cls: timings.cls <= BUDGETS.cls, tbtMs: timings.tbtMs <= BUDGETS.tbtMs },
        },
      },
      links,
    };
  }

  private async checkLinks(base: URL, hrefs: string[]): Promise<PageAudit['links']> {
    const preview = base.searchParams.get('preview');
    const targets = [
      ...new Set(
        hrefs
          .filter(href => href.startsWith('/') && !href.startsWith('//'))
          .map(href => {
            const target = new URL(href, base);
            if (preview && !target.searchParams.has('preview')) target.searchParams.set('preview', preview);
            return target.toString();
          })
          .filter(target => new URL(target).pathname !== base.pathname),
      ),
    ].slice(0, 15);
    const broken: PageAudit['links']['broken'] = [];
    for (const target of targets) {
      const problem = await this.withPage('desktop', async page => {
        const status = await this.load(page, new URL(target)).catch(() => null);
        if (status == null) return "didn't load";
        if (status >= 400) return `answered ${status}`;
        return (await page.locator('[data-not-found]').count()) > 0 ? 'shows a not-found page' : null;
      });
      if (problem) {
        const shown = new URL(target);
        shown.searchParams.delete('preview');
        broken.push({ href: `${shown.pathname}${shown.search}`, reason: problem });
      }
    }
    return { checked: targets.length, broken };
  }
}
