import type { Locator, Page } from 'playwright-core';
import sharp from 'sharp';
import { captureOutline, describe, findAgain, Outline, OutlineNode, RememberedNode } from './page-outline';

export class DriverError extends Error {}

/** One action of browser_act. Exactly one field is set. */
export interface BrowserAction {
    click?: string | null;
    type?: { ref: string; text: string; submit?: boolean | null } | null;
    select?: { ref: string; value: string } | null;
    hover?: string | null;
    press?: string | null;
    scroll?: { direction?: 'UP' | 'DOWN' | null; to?: string | null } | null;
    back?: boolean | null;
    forward?: boolean | null;
    goto?: string | null;
    tab?: number | null;
    closeTab?: number | null;
    waitMs?: number | null;
}

export interface Shot {
    data: Buffer;
    width: number;
    height: number;
}

const SECRET_FIELDS = /password|card|cc-|cvc|cvv|security.?code|one-time-code|otp|iban|ssn/i;
const MAX_SHOT_WIDTH = 1280;
const TILE_HEIGHT = 1600;
const MAX_TILES = 4;
const READ_PAGE = 12_000;

/** Waits until the page stops changing: loaded, no animation running, the DOM quiet for 300 ms (5 s at most). */
export async function settle(page: Page, timeoutMs = 5000): Promise<void> {
    await page.waitForLoadState('domcontentloaded', { timeout: timeoutMs }).catch(() => undefined);
    await page.waitForLoadState('networkidle', { timeout: Math.min(timeoutMs, 3000) }).catch(() => undefined);
    await page
        .evaluate(
            async ({ quietMs, limitMs }) => {
                const started = performance.now();
                let last = performance.now();
                const observer = new MutationObserver(() => (last = performance.now()));
                observer.observe(document, { subtree: true, childList: true, attributes: true, characterData: true });
                try {
                    while (performance.now() - started < limitMs) {
                        const animating = document
                            .getAnimations()
                            .some(animation => animation.playState === 'running' && animation.effect?.getComputedTiming().iterations !== Infinity);
                        if (!animating && performance.now() - last >= quietMs) return;
                        await new Promise(resolve => setTimeout(resolve, 50));
                    }
                } finally {
                    observer.disconnect();
                }
            },
            { quietMs: 300, limitMs: Math.min(timeoutMs, 3000) },
        )
        .catch(() => undefined);
}

function locate(page: Page, ref: string, previous: RememberedNode[] | null, outline: Outline): { node: OutlineNode; locator: Locator } {
    if (!/^e\d+$/.test(ref)) throw new DriverError(`"${ref}" isn't a ref. Use a ref from the outline, such as e12.`);
    const node = findAgain(ref, previous, outline);
    if (!node) throw new DriverError(`${ref} isn't on the page any more, or the page changed around it. Look at the new outline and pick again.`);
    return { node, locator: page.locator(`aria-ref=${node.ref}`) };
}

async function explain(error: unknown, node: OutlineNode, verb: string): Promise<DriverError> {
    const message = error instanceof Error ? error.message : String(error);
    if (/intercepts pointer events/.test(message)) {
        return new DriverError(`Couldn't ${verb} ${describe(node)}: something is on top of it, often a cookie banner or a popup. Close that first.`);
    }
    if (/not visible|outside of the viewport/i.test(message)) {
        return new DriverError(`Couldn't ${verb} ${describe(node)}: it isn't visible. Scroll to it, or open the menu it's in.`);
    }
    return new DriverError(`Couldn't ${verb} ${describe(node)}: ${message.split('\n')[0]}`);
}

/**
 * Does one action on the page. Returns the page the session should continue on (a click can open a new tab).
 * Typing into password, card or one-time-code fields is refused: browsing is read-only on other people's sites.
 */
export async function act(page: Page, action: BrowserAction, previous: RememberedNode[] | null, checkUrl: (url: string) => string): Promise<Page> {
    const set = Object.entries(action).filter(([, value]) => value !== undefined && value !== null && value !== false);
    if (set.length !== 1) throw new DriverError('Give exactly one action, such as { click: "e12" } or { scroll: { direction: DOWN } }.');
    const context = page.context();
    if (action.goto) {
        await page.goto(checkUrl(action.goto), { waitUntil: 'domcontentloaded', timeout: 30_000 });
        return page;
    }
    if (action.back) {
        await page.goBack({ waitUntil: 'domcontentloaded', timeout: 15_000 }).catch(() => undefined);
        return page;
    }
    if (action.forward) {
        await page.goForward({ waitUntil: 'domcontentloaded', timeout: 15_000 }).catch(() => undefined);
        return page;
    }
    if (action.tab !== undefined && action.tab !== null) {
        const tab = context.pages()[action.tab];
        if (!tab) throw new DriverError(`There is no tab ${action.tab}. Tabs are numbered from 0.`);
        await tab.bringToFront();
        return tab;
    }
    if (action.closeTab !== undefined && action.closeTab !== null) {
        const pages = context.pages();
        const tab = pages[action.closeTab];
        if (!tab) throw new DriverError(`There is no tab ${action.closeTab}.`);
        if (pages.length === 1) throw new DriverError("That's the only tab. Use browser_close to end the session.");
        await tab.close();
        return context.pages()[Math.max(0, action.closeTab - 1)];
    }
    if (action.press) {
        await page.keyboard.press(action.press);
        return page;
    }
    if (action.waitMs) {
        await page.waitForTimeout(Math.min(Math.max(action.waitMs, 100), 10_000));
        return page;
    }
    if (action.scroll && !action.scroll.to) {
        const height = await page.evaluate(() => innerHeight);
        await page.mouse.wheel(0, (action.scroll.direction === 'UP' ? -1 : 1) * Math.round(height * 0.85));
        return page;
    }
    const outline = await captureOutline(page);
    if (action.scroll?.to) {
        const { node, locator } = locate(page, action.scroll.to, previous, outline);
        await locator.scrollIntoViewIfNeeded({ timeout: 5000 }).catch(async error => {
            throw await explain(error, node, 'scroll to');
        });
        return page;
    }
    if (action.click) {
        const { node, locator } = locate(page, action.click, previous, outline);
        const opened = context.waitForEvent('page', { timeout: 1500 }).catch(() => null);
        await locator.click({ timeout: 5000 }).catch(async error => {
            throw await explain(error, node, 'click');
        });
        const tab = await opened;
        if (tab) {
            await tab.waitForLoadState('domcontentloaded', { timeout: 15_000 }).catch(() => undefined);
            return tab;
        }
        return page;
    }
    if (action.hover) {
        const { node, locator } = locate(page, action.hover, previous, outline);
        await locator.hover({ timeout: 5000 }).catch(async error => {
            throw await explain(error, node, 'hover over');
        });
        return page;
    }
    if (action.type) {
        const { node, locator } = locate(page, action.type.ref, previous, outline);
        const field = await locator
            .evaluate(element => {
                const input = element as HTMLInputElement;
                return [input.type, input.name, input.id, input.autocomplete, input.getAttribute('aria-label')].filter(Boolean).join(' ');
            })
            .catch(() => '');
        if (SECRET_FIELDS.test(field) || SECRET_FIELDS.test(node.name)) {
            throw new DriverError(`${describe(node)} looks like a password, card or code field. Browsing is read-only: don't sign in or pay on other sites.`);
        }
        await locator.fill(action.type.text, { timeout: 5000 }).catch(async error => {
            throw await explain(error, node, 'type into');
        });
        if (action.type.submit) await locator.press('Enter');
        return page;
    }
    if (action.select) {
        const { node, locator } = locate(page, action.select.ref, previous, outline);
        const native = await locator.evaluate(element => element.tagName === 'SELECT').catch(() => false);
        if (native) {
            await locator.selectOption({ label: action.select.value }).catch(() => locator.selectOption(action.select!.value));
            return page;
        }
        await locator.click({ timeout: 5000 }).catch(async error => {
            throw await explain(error, node, 'open');
        });
        const option = page.getByRole('option', { name: action.select.value, exact: false });
        if (!(await option.count())) throw new DriverError(`${describe(node)} opened, but has no option called "${action.select.value}".`);
        await option.first().click({ timeout: 5000 });
        return page;
    }
    throw new DriverError('Unknown action.');
}

async function fit(data: Buffer): Promise<Shot> {
    const image = sharp(data);
    const meta = await image.metadata();
    const resized = meta.width && meta.width > MAX_SHOT_WIDTH ? image.resize({ width: MAX_SHOT_WIDTH }) : image;
    const { data: out, info } = await resized.jpeg({ quality: 72 }).toBuffer({ resolveWithObject: true });
    return { data: out, width: info.width, height: info.height };
}

/** The visible screen, an element, or the whole page cut into up to four tiles from the top. */
export async function screenshots(page: Page, options: { fullPage?: boolean; element?: Locator }): Promise<Shot[]> {
    if (options.element) {
        return [await fit(await options.element.screenshot({ type: 'jpeg', quality: 80, timeout: 10_000 }))];
    }
    if (!options.fullPage) {
        return [await fit(await page.screenshot({ type: 'jpeg', quality: 80, timeout: 15_000 }))];
    }
    const { width, height } = await page.evaluate(() => ({ width: innerWidth, height: Math.min(document.documentElement.scrollHeight, 20_000) }));
    const full = await page.screenshot({ type: 'png', fullPage: true, clip: { x: 0, y: 0, width, height: Math.min(height, TILE_HEIGHT * MAX_TILES) }, timeout: 30_000 });
    const meta = await sharp(full).metadata();
    const tiles: Shot[] = [];
    for (let top = 0; top < (meta.height ?? 0) && tiles.length < MAX_TILES; top += TILE_HEIGHT) {
        const tile = await sharp(full)
            .extract({ left: 0, top, width: meta.width ?? width, height: Math.min(TILE_HEIGHT, (meta.height ?? 0) - top) })
            .toBuffer();
        tiles.push(await fit(tile));
    }
    return tiles;
}

export function elementFor(page: Page, ref: string, previous: RememberedNode[] | null, outline: Outline): Locator {
    return locate(page, ref, previous, outline).locator;
}

/** The page as readable text: headings, paragraphs, lists, links with their addresses and pictures with their alt text. */
export async function readPage(page: Page, offset: number): Promise<{ text: string; length: number; nextOffset: number | null }> {
    const text: string = await page.evaluate(() => {
        const SKIP = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'SVG', 'TEMPLATE', 'IFRAME', 'CANVAS']);
        const BLOCK = /^(P|DIV|SECTION|ARTICLE|MAIN|HEADER|FOOTER|NAV|ASIDE|UL|OL|LI|TABLE|TR|FORM|FIGURE|BLOCKQUOTE|H[1-6]|DT|DD)$/;
        const out: string[] = [];
        let line = '';
        const flush = () => {
            const trimmed = line.replace(/\s+/g, ' ').trim();
            if (trimmed) out.push(trimmed);
            line = '';
        };
        const hidden = (element: Element) => {
            const style = getComputedStyle(element);
            return style.display === 'none' || style.visibility === 'hidden' || element.getAttribute('aria-hidden') === 'true';
        };
        const walk = (node: Node) => {
            if (node.nodeType === Node.TEXT_NODE) {
                line += node.textContent ?? '';
                return;
            }
            if (node.nodeType !== Node.ELEMENT_NODE) return;
            const element = node as HTMLElement;
            if (SKIP.has(element.tagName) || hidden(element)) return;
            const tag = element.tagName;
            if (tag === 'IMG') {
                const image = element as HTMLImageElement;
                if (image.alt || image.currentSrc) line += ` ![${image.alt}](${image.currentSrc || image.src}) `;
                return;
            }
            if (tag === 'A') {
                const href = (element as HTMLAnchorElement).href;
                const label = element.innerText.replace(/\s+/g, ' ').trim();
                if (label) line += href && !href.startsWith('javascript:') ? ` [${label}](${href}) ` : ` ${label} `;
                return;
            }
            if (tag === 'BR') {
                flush();
                return;
            }
            const block = BLOCK.test(tag);
            if (block) flush();
            if (/^H[1-6]$/.test(tag)) line += `${'#'.repeat(Number(tag[1]))} `;
            if (tag === 'LI') line += '- ';
            for (const child of element.childNodes) walk(child);
            if (block) flush();
            else line += ' ';
        };
        walk(document.body);
        flush();
        return out.join('\n');
    });
    const start = Math.max(0, Math.min(offset, text.length));
    const end = Math.min(text.length, start + READ_PAGE);
    return { text: text.slice(start, end), length: text.length, nextOffset: end < text.length ? end : null };
}
