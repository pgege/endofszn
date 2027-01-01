import { SCREENS, type CheckItem, type PreviewScreen } from '@pgege/kaboo-workspace/artifacts';
import type { Browser, BrowserContext, Page } from 'playwright-core';

/**
 * The page checks a version passes before going live, in a real browser against its built pages: every checked page
 * loads on a phone and a desktop without errors or the not-found page, its pictures load, its links lead somewhere,
 * it has no serious accessibility problems, and the shopper's journey works (an even-handed consent choice, adding to
 * the cart, checkout offered). Ported from kaboo-studio's VersionChecks and EndofSzn's KitChecks.
 */

type Device = 'phone' | 'desktop';

const DEVICES: Record<Device, { width: number; height: number; deviceScaleFactor: number; mobile: boolean; userAgent: string }> = {
  phone: {
    width: 390,
    height: 844,
    deviceScaleFactor: 2,
    mobile: true,
    userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1',
  },
  desktop: { width: 1366, height: 900, deviceScaleFactor: 1, mobile: false, userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36' },
};

const contextOptions = (device: Device) => {
  const spec = DEVICES[device];
  return { viewport: { width: spec.width, height: spec.height }, deviceScaleFactor: spec.deviceScaleFactor, isMobile: spec.mobile, hasTouch: spec.mobile, userAgent: spec.userAgent };
};

export const WCAG_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];
const MAX_ROUTES = 8;
const MAX_LINKS = 15;
/** How many pages are checked at once, each in a clean browser context of its own. */
const PAGES_AT_ONCE = 4;
/** The Shop API's own failures are the store's data, not the design's errors (as the studio's checks treated them). */
const SHOP_API = '/shop-api';

/**
 * The storefront kit's placeholder product page (PLACEHOLDER_PRODUCT_PATH), built only while a store has no products so
 * the product route still has a page; it shows "not found", so product rules (Add to cart, product JSON-LD) skip it.
 */
export function isPlaceholderProduct(path: string): boolean {
  return /\/products\/example\/?$/.test(path);
}

/** The routes to check from the built pages (`products/tee/index.html` → `/products/tee/`): the shallowest eight. */
export function checkedRoutes(pages: string[]): string[] {
  const routes = pages
    .filter(file => file === 'index.html' || file.endsWith('/index.html'))
    .map(file => `/${file.replace(/index\.html$/, '')}`)
    .sort((a, b) => a.split('/').length - b.split('/').length || a.localeCompare(b));
  return routes.length ? routes.slice(0, MAX_ROUTES) : ['/'];
}

/** The site's own links among a page's hrefs, as URLs under the site's base, without the page itself. */
export function linkTargets(site: URL, page: URL, hrefs: string[]): string[] {
  const base = site.pathname.replace(/\/$/, '');
  return [
    ...new Set(
      hrefs
        .filter(href => href.startsWith('/') && !href.startsWith('//'))
        .map(href => new URL(base && !href.startsWith(`${base}/`) && href !== base ? `${base}${href}` : href, site))
        .map(url => {
          url.hash = '';
          return url.toString();
        })
        .filter(target => new URL(target).pathname !== page.pathname),
    ),
  ];
}

/**
 * Whether the page shows the not-found page: marked with `data-not-found`, or React Router matched the catch-all
 * route (`*`), as the storefront template's not-found route is.
 */
async function showsNotFound(page: Page): Promise<boolean> {
  if ((await page.locator('[data-not-found]').count()) > 0) return true;
  return page.evaluate(() => {
    const router = (window as unknown as { __reactRouterDataRouter?: { state: { matches: Array<{ route: { path?: string } }> } } }).__reactRouterDataRouter;
    return router?.state.matches.at(-1)?.route.path === '*';
  });
}

/** Waits for the page's requests to finish (Playwright's network-idle signal), giving up after 8 seconds. */
function settleNetwork(page: Page) {
  return page.waitForLoadState('networkidle', { timeout: 8000 }).catch(() => undefined);
}

async function inBatches<T, R>(items: T[], size: number, work: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let next = 0;
  const lane = async () => {
    for (let index = next++; index < items.length; index = next++) results[index] = await work(items[index]);
  };
  await Promise.all(Array.from({ length: Math.min(size, items.length) }, lane));
  return results;
}

interface Outcome {
  check: string;
  ok: boolean;
  detail?: string;
}

/** The shopper's journey on one page (EndofSzn's KitChecks): consent on every page, the cart on product pages. */
async function journey(page: Page, url: string): Promise<Outcome[]> {
  const checks: Outcome[] = [];
  await page.context().clearCookies();
  await page.goto(url, { waitUntil: 'load' });
  await page.evaluate(() => localStorage.clear());
  await page.reload({ waitUntil: 'load' });
  await settleNetwork(page);
  const allow = page.getByRole('button', { name: /^(allow|accept)/i }).first();
  const decline = page.getByRole('button', { name: /^(decline|reject)/i }).first();
  if ((await allow.count()) > 0 && (await decline.count()) > 0) {
    const [a, d] = [await allow.boundingBox(), await decline.boundingBox()];
    const equal = Boolean(a && d && Math.abs(a.height - d.height) <= 2 && Math.min(a.width, d.width) / Math.max(a.width, d.width) >= 0.75);
    checks.push({ check: 'the consent choice offers Allow and Decline with equal weight', ok: equal, ...(equal ? {} : { detail: 'the two buttons differ in size' }) });
    await decline.click().catch(() => undefined);
  } else {
    checks.push({ check: 'the consent choice offers Allow and Decline with equal weight', ok: false, detail: 'no consent banner with Allow and Decline appeared for a new visitor' });
  }
  // The cart is checked on a real product page; the kit's placeholder (a store with no products yet) has none to add.
  const path = new URL(url).pathname;
  if (!/\/products\/[^/]+\/?$/.test(path) || isPlaceholderProduct(path)) return checks;
  const cartButton = page.getByRole('button', { name: /^cart/i }).first();
  const before = (await cartButton.getAttribute('aria-label').catch(() => null)) ?? (await cartButton.textContent().catch(() => null));
  const add = page.getByRole('button', { name: /add to (cart|bag)/i }).first();
  if (!(await add.count())) {
    checks.push({ check: 'adding to the cart works', ok: false, detail: 'there is no Add to cart button on the product page' });
    return checks;
  }
  await add.click({ timeout: 5000 }).catch(() => undefined);
  const added = await page
    .waitForFunction(
      previous => {
        const button = [...document.querySelectorAll('button')].find(candidate => /^cart/i.test(candidate.getAttribute('aria-label') ?? candidate.textContent ?? ''));
        const label = button?.getAttribute('aria-label') ?? button?.textContent ?? '';
        return (label && label !== previous && /[1-9]/.test(label)) || Boolean(document.querySelector('dialog[open], [role="dialog"]'));
      },
      before,
      { timeout: 8000 },
    )
    .then(() => true)
    .catch(() => false);
  checks.push({ check: 'adding to the cart works', ok: added, ...(added ? {} : { detail: 'the cart did not change after Add to cart' }) });
  const checkout = page.getByRole('button', { name: /checkout/i }).or(page.getByRole('link', { name: /checkout/i }));
  const offered = added && (await checkout.count()) > 0;
  checks.push({ check: 'checkout is offered once something is in the cart', ok: offered, ...(offered ? {} : { detail: 'no Checkout button or link appeared' }) });
  return checks;
}

type Axe = new (options: { page: Page }) => { withTags(tags: string[]): { analyze(): Promise<{ violations: Array<{ id: string; impact?: string | null; help: string; nodes: unknown[] }> }> } };

/** axe-core's Playwright runner, when installed. */
async function loadAxe(): Promise<Axe | null> {
  try {
    const module = (await import('@axe-core/playwright' as string)) as { default: Axe | { default: Axe } };
    return 'default' in module.default ? module.default.default : module.default;
  } catch {
    return null;
  }
}

interface PageResult {
  route: string;
  device: Device;
  problems: string[];
  pictures: string[];
  links: string[];
  accessibility: string[];
  journey: Outcome[];
}

async function checkPage(browser: Browser, site: URL, route: string, device: Device, axe: Axe | null): Promise<PageResult> {
  const context = await browser.newContext(contextOptions(device));
  const result: PageResult = { route, device, problems: [], pictures: [], links: [], accessibility: [], journey: [] };
  try {
    const page = await context.newPage();
    const errors: string[] = [];
    const brokenPictures = new Set<string>();
    page.on('pageerror', error => errors.push(error.message));
    page.on('console', message => {
      if (message.type() !== 'error' || /favicon/.test(message.text())) return;
      if (new URL(message.location().url || site.origin, site.origin).pathname.includes(SHOP_API)) return;
      errors.push(message.text().slice(0, 300));
    });
    page.on('response', response => {
      if (response.request().resourceType() === 'image' && response.status() >= 400) brokenPictures.add(response.url());
    });
    page.on('requestfailed', request => {
      if (request.resourceType() === 'image') brokenPictures.add(request.url());
    });
    const url = new URL(route.slice(1), site).toString();
    const response = await page.goto(url, { waitUntil: 'load', timeout: 30_000 }).catch(error => {
      result.problems.push(`didn't load: ${String(error).split('\n')[0]}`);
      return null;
    });
    await settleNetwork(page);
    if (response && response.status() >= 400) result.problems.push(`answered ${response.status()}`);
    if (await showsNotFound(page)) result.problems.push('shows the not-found page');
    result.problems.push(...errors.map(error => `error: ${error}`));
    const unloaded = await page.$$eval('img', images =>
      images.filter(image => image.complete && image.naturalWidth === 0 && (image.currentSrc || image.getAttribute('src'))).map(image => image.currentSrc || image.getAttribute('src') || ''),
    );
    for (const source of unloaded) brokenPictures.add(source);
    result.pictures = [...brokenPictures];
    if (device === 'phone') {
      result.links = linkTargets(site, new URL(url), await page.$$eval('a[href]', anchors => anchors.map(anchor => anchor.getAttribute('href') ?? '')));
      if (axe) {
        const analysis = await new axe({ page }).withTags(WCAG_TAGS).analyze();
        for (const violation of analysis.violations) {
          if (violation.impact === 'serious' || violation.impact === 'critical') result.accessibility.push(`${route}: ${violation.id} (${violation.impact}, ${violation.nodes.length}) ${violation.help}`);
        }
      }
    }
    result.journey = await journey(page, url);
  } finally {
    await context.close().catch(() => undefined);
  }
  return result;
}

/** Opens each link in a clean phone context: it must answer and not show the not-found page. */
async function checkLinks(browser: Browser, site: URL, targets: string[]): Promise<string[]> {
  const broken: string[] = [];
  await inBatches(targets, PAGES_AT_ONCE, async target => {
    const context: BrowserContext = await browser.newContext(contextOptions('phone'));
    try {
      const page = await context.newPage();
      const response = await page.goto(target, { waitUntil: 'load', timeout: 30_000 }).catch(() => null);
      await settleNetwork(page);
      const pathname = new URL(target).pathname;
      const path = pathname.startsWith(site.pathname) ? `/${pathname.slice(site.pathname.length)}` : pathname;
      if (!response) broken.push(`${path} didn't load`);
      else if (response.status() >= 400) broken.push(`${path} answered ${response.status()}`);
      else if (await showsNotFound(page)) broken.push(`${path} shows the not-found page`);
    } finally {
      await context.close().catch(() => undefined);
    }
  });
  return broken.sort();
}

const summary = (failures: string[], passed: string) => (failures.length ? `${failures.length} problem${failures.length === 1 ? '' : 's'}: ${failures.slice(0, 5).join('; ')}${failures.length > 5 ? '…' : ''}` : passed);

const item = (name: string, failures: string[], passed: string): CheckItem => ({ name, status: failures.length ? 'failed' : 'passed', message: summary(failures, passed), blocks: true, overridable: true });

/** The names of the page checks, in the order they're reported. */
/**
 * A picture of one page as a shopper sees it on a phone or a desktop: the first screen, after the page has loaded
 * and its pictures have arrived. JPEG, to keep it small for the model.
 */
export interface ScreenshotFrame {
  /** The whole page, top to bottom. */
  fullPage?: boolean;
  /** Only the first element this CSS selector matches. */
  selector?: string;
  /** The screen after scrolling down this many pixels. */
  scrollY?: number;
}

const TABLET_AGENT = 'Mozilla/5.0 (iPad; CPU OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';

/** A screen of any size: phones and tablets as touch devices with a mobile browser at double density, the rest as desktops. */
const screenOptions = (screen: PreviewScreen) => {
  const mobile = SCREENS[screen.device].mobile;
  const userAgent = screen.device === 'tablet' ? TABLET_AGENT : DEVICES[mobile ? 'phone' : 'desktop'].userAgent;
  return { viewport: { width: screen.width, height: screen.height }, deviceScaleFactor: mobile ? 2 : 1, isMobile: mobile, hasTouch: mobile, userAgent };
};

export async function screenshotPage(url: string, screen: PreviewScreen, options: { browserEndpoint?: string; frame?: ScreenshotFrame } = {}): Promise<Buffer> {
  const frame = options.frame ?? {};
  const { chromium } = await import('playwright-core');
  const browser = options.browserEndpoint ? await chromium.connectOverCDP(options.browserEndpoint, { timeout: 20_000 }) : await chromium.launch({ headless: true });
  try {
    const context = await browser.newContext(screenOptions(screen));
    const page = await context.newPage();
    await page.goto(url, { waitUntil: 'networkidle', timeout: 30_000 });
    if (frame.selector) {
      const element = page.locator(frame.selector).first();
      if (!(await element.count())) throw new Error(`Nothing on the page matches ${frame.selector}`);
      return await element.screenshot({ type: 'jpeg', quality: 80 });
    }
    if (frame.scrollY) {
      await page.evaluate(y => window.scrollTo(0, y), frame.scrollY);
      // Pictures that load as they scroll into view.
      await page.waitForLoadState('networkidle', { timeout: 10_000 }).catch(() => undefined);
    }
    return await page.screenshot({ type: 'jpeg', quality: 80, fullPage: Boolean(frame.fullPage) });
  } finally {
    await browser.close();
  }
}

/**
 * A small picture of a page for lists (the design page's version picker): the top of the page at a desktop width,
 * drawn at half scale (640 by 400) as a light JPEG of a few tens of kilobytes.
 */
export async function thumbnailOfPage(url: string, options: { browserEndpoint?: string } = {}): Promise<Buffer> {
  const { chromium } = await import('playwright-core');
  const browser = options.browserEndpoint ? await chromium.connectOverCDP(options.browserEndpoint, { timeout: 20_000 }) : await chromium.launch({ headless: true });
  try {
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 0.5 });
    const page = await context.newPage();
    await page.goto(url, { waitUntil: 'networkidle', timeout: 30_000 });
    return await page.screenshot({ type: 'jpeg', quality: 70 });
  } finally {
    await browser.close();
  }
}

export const PAGE_CHECKS = ['pages', 'shopper journey', 'pictures', 'links', 'accessibility'] as const;

/** Every page check as one that couldn't run, with the reason. */
export function pageChecksCouldnt(reason: string): CheckItem[] {
  return PAGE_CHECKS.map(name => ({ name, status: 'couldnt', message: reason, blocks: true, overridable: true }));
}

/**
 * Runs the page checks against a built site at `site` (a URL ending in `/`), on the given routes, in Chromium: a
 * DevTools endpoint when given, else Playwright's own (`npx playwright-core install chromium`).
 */
export async function pageChecks(site: string, routes: string[], options: { browserEndpoint?: string } = {}): Promise<CheckItem[]> {
  let browser: Browser;
  try {
    const { chromium } = await import('playwright-core');
    browser = options.browserEndpoint ? await chromium.connectOverCDP(options.browserEndpoint, { timeout: 20_000 }) : await chromium.launch({ headless: true });
  } catch (error) {
    return pageChecksCouldnt(`No browser for the page checks: ${(error as Error).message.split('\n')[0]}`);
  }
  try {
    const base = new URL(site);
    const axe = await loadAxe();
    const visits = routes.flatMap(route => (['phone', 'desktop'] as const).map(device => ({ route, device })));
    const results = await inBatches(visits, PAGES_AT_ONCE, visit => checkPage(browser, base, visit.route, visit.device, axe));
    const brokenLinks = await checkLinks(browser, base, [...new Set(results.flatMap(result => result.links))].slice(0, MAX_LINKS));
    const at = (result: PageResult) => `${result.route} (${result.device})`;
    const journeys = results.flatMap(result => result.journey.filter(outcome => !outcome.ok).map(outcome => `${at(result)} ${outcome.check}${outcome.detail ? `: ${outcome.detail}` : ''}`));
    return [
      item('pages', results.flatMap(result => result.problems.map(problem => `${at(result)} ${problem}`)), `${routes.length} page${routes.length === 1 ? '' : 's'} load cleanly on phone and desktop`),
      item('shopper journey', [...new Set(journeys)], 'Consent, adding to the cart and checkout work'),
      item('pictures', [...new Set(results.flatMap(result => result.pictures.map(source => `${result.route} ${source}`)))], 'Every picture loads'),
      item('links', brokenLinks, 'Every link checked leads to a page'),
      axe
        ? item('accessibility', results.flatMap(result => result.accessibility), 'No serious accessibility problems')
        : { name: 'accessibility', status: 'couldnt', message: 'The accessibility checker (@axe-core/playwright) is not installed', blocks: true, overridable: true },
    ];
  } finally {
    await browser.close().catch(() => undefined);
  }
}
