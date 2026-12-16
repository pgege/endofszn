import type { RenderedPage } from '@endofszn/store-brand';
import { Injectable } from '@nestjs/common';
import { EventBus, Logger, RequestContext } from '@vendure/core';
import { checkedUrl } from '../../brand/services/public-fetch';
import { WebRouter } from '../providers/router';
import { WebResearchEvent } from '../web.events';
import { settle } from './page-driver';
import { isPublicHost } from './public-host';
import { WebUsageService } from './web-usage.service';

/**
 * Renders one public page in a short-lived browser and collects what it shows: the colours on screen weighted by area,
 * text and buttons, the fonts headings and text use, the logo in the header and the largest pictures. The brand kit
 * uses it, so sites built by JavaScript work. Returns null when no browser provider is set up or the page fails, and
 * the caller falls back to reading the page's code.
 */
@Injectable()
export class PageRenderService {
    constructor(
        private router: WebRouter,
        private usage: WebUsageService,
        private eventBus: EventBus,
    ) {}

    async render(ctx: RequestContext, input: string): Promise<RenderedPage | null> {
        const provider = this.router.browserProvider();
        if (!provider) return null;
        const url = checkedUrl(input).toString();
        await this.usage.use(ctx.channelId, 'page');
        const started = await provider.start(`endofszn-brand-${Date.now()}`, { width: 1280, height: 800 }, 300);
        try {
            const browser = await provider.connect(started.id, started.endpoint);
            try {
                const context = browser.contexts()[0] ?? (await browser.newContext());
                const page = context.pages()[0] ?? (await context.newPage());
                await context.route('**/*', async route => {
                    const request = route.request();
                    if (request.isNavigationRequest() && request.method() !== 'GET') return route.abort('blockedbyclient');
                    const host = new URL(request.url()).hostname;
                    if (!provider.isolated && /^https?:/.test(request.url()) && !(await isPublicHost(host))) return route.abort('blockedbyclient');
                    return route.continue();
                });
                await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30_000 });
                await settle(page, 8000);
                const rendered = await page.evaluate(collectBrand);
                await this.eventBus.publish(new WebResearchEvent(ctx, 'opened', { url: page.url(), provider: provider.name }));
                return { ...rendered, url: page.url() };
            } finally {
                await browser.close().catch(() => undefined);
            }
        } catch (error) {
            Logger.warn(`Rendering ${url} for its brand failed: ${(error as Error).message.split('\n')[0]}`, 'PageRender');
            return null;
        } finally {
            await provider.stop(started.id, started.endpoint).catch(() => undefined);
        }
    }
}

/** Runs in the page. */
function collectBrand(): Omit<RenderedPage, 'url'> {
    const visible = (element: Element) => {
        const box = element.getBoundingClientRect();
        if (!box.width || !box.height || box.top > innerHeight * 3) return false;
        const style = getComputedStyle(element);
        return style.visibility !== 'hidden' && style.display !== 'none' && Number(style.opacity) > 0.05;
    };
    const colors = new Map<string, number>();
    const add = (color: string, weight: number) => {
        if (!color || color === 'transparent' || /rgba\([^)]*,\s*0(\.0+)?\)$/.test(color)) return;
        colors.set(color, (colors.get(color) ?? 0) + weight);
    };
    const screen = innerWidth * innerHeight;
    const elements = [...document.querySelectorAll('body *')].slice(0, 4000);
    for (const element of elements) {
        if (!visible(element)) continue;
        const style = getComputedStyle(element);
        const box = element.getBoundingClientRect();
        const interactive = element.matches('a, button, [role="button"], input[type="submit"], input[type="button"]');
        add(style.backgroundColor, (Math.min(box.width * box.height, screen) / screen) * 100 * (interactive ? 4 : 1));
        const hasText = [...element.childNodes].some(node => node.nodeType === Node.TEXT_NODE && node.textContent?.trim());
        if (hasText) add(style.color, interactive ? 12 : 1);
        if (interactive && style.borderStyle !== 'none' && parseFloat(style.borderTopWidth) > 0) add(style.borderTopColor, 6);
    }
    add(getComputedStyle(document.body).backgroundColor, 100);
    add(getComputedStyle(document.documentElement).backgroundColor, 50);
    const theme = document.querySelector('meta[name="theme-color"]')?.getAttribute('content');
    if (theme) add(theme, 30);

    const fontsOf = (selector: string, limit: number) =>
        [...document.querySelectorAll(selector)]
            .filter(visible)
            .slice(0, limit)
            .map(element => getComputedStyle(element).fontFamily);

    const header = document.querySelector('header, [role="banner"]') ?? document.body;
    const logoish = (element: Element) => /logo|brand/i.test(`${element.className} ${element.id} ${element.getAttribute('alt') ?? ''} ${element.getAttribute('aria-label') ?? ''}`);
    const headerImages = [...header.querySelectorAll('img')].filter(image => visible(image) && image.getBoundingClientRect().top < 250);
    const logoImage = headerImages.find(image => logoish(image) || (image.closest('a') && logoish(image.closest('a')!))) ?? headerImages.find(image => image.closest('a[href="/"], a[href="./"]')) ?? headerImages[0];
    let logo: string | null = logoImage ? logoImage.currentSrc || logoImage.src : null;
    if (!logo) {
        const background = [...header.querySelectorAll('*')].find(element => logoish(element) && /url\(/.test(getComputedStyle(element).backgroundImage));
        logo = background ? (getComputedStyle(background).backgroundImage.match(/url\(["']?([^"')]+)["']?\)/)?.[1] ?? null) : null;
    }
    if (!logo) logo = document.querySelector<HTMLLinkElement>('link[rel~="apple-touch-icon"]')?.href ?? null;

    const images = [...document.querySelectorAll('img')]
        .filter(image => visible(image) && image.naturalWidth >= 300 && image !== logoImage)
        .map(image => ({ src: image.currentSrc || image.src, area: image.getBoundingClientRect().width * image.getBoundingClientRect().height }))
        .sort((a, b) => b.area - a.area)
        .map(image => image.src);
    const share = document.querySelector('meta[property="og:image"]')?.getAttribute('content');

    const meta = (selector: string) => document.querySelector(selector)?.getAttribute('content')?.trim() || null;
    return {
        name: meta('meta[property="og:site_name"]') ?? (document.title.trim() || null),
        description: meta('meta[name="description"]') ?? meta('meta[property="og:description"]'),
        colors: [...colors.entries()],
        headingFonts: fontsOf('h1, h2, h3', 40),
        bodyFonts: fontsOf('p, li, a, button', 200),
        logo,
        images: [...(share ? [share] : []), ...images].slice(0, 8),
    };
}
