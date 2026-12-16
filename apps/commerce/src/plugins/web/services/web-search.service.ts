import { Injectable } from '@nestjs/common';
import { DEFAULT_CHANNEL_CODE } from '@vendure/common/lib/shared-constants';
import { EventBus, ForbiddenError, RequestContext, UserInputError } from '@vendure/core';
import sharp from 'sharp';
import { fetchPublic } from '../../brand/services/public-fetch';
import { Recency, SearchError, SearchKind, SearchResult } from '../providers/search-provider';
import { WebRouter } from '../providers/router';
import { WebResearchEvent } from '../web.events';
import { WebUsageService } from './web-usage.service';

export interface WebSearchInput {
    query: string;
    kind?: string | null;
    sites?: string[] | null;
    recency?: string | null;
    limit?: number | null;
}

const KINDS: Record<string, SearchKind> = { WEB: 'web', NEWS: 'news', IMAGES: 'images' };
const RECENCY: Record<string, Recency> = { DAY: 'day', WEEK: 'week', MONTH: 'month', YEAR: 'year' };
const CONTENT_PER_RESULT = 3000;
const SHEET_COLUMNS = 4;
const THUMB = 256;
const MAX_SHEET = 12;

const FAILURES: Record<SearchError['kind'], (reason: string) => string> = {
    refused: reason => `The search was refused: ${reason}. Try other words`,
    busy: () => 'Web search is busy. Try again in a minute',
    unavailable: reason => `Web search isn't available right now: ${reason}`,
    failed: reason => `The search failed: ${reason}`,
};

function trimmed(result: SearchResult): SearchResult {
    const content = result.content.replace(/\n{3,}/g, '\n\n').trim();
    return { ...result, content: content.length > CONTENT_PER_RESULT ? `${content.slice(0, CONTENT_PER_RESULT)}… (open the page for the rest)` : content };
}

function site(value: string): string {
    const host = value.trim().replace(/^https?:\/\//, '').split('/')[0].toLowerCase();
    if (!/^[a-z0-9.-]+\.[a-z]{2,}$/.test(host)) throw new UserInputError(`"${value}" isn't a site, such as example.com`);
    return host;
}

@Injectable()
export class WebSearchService {
    constructor(
        private router: WebRouter,
        private usage: WebUsageService,
        private eventBus: EventBus,
    ) {}

    async search(ctx: RequestContext, input: WebSearchInput) {
        if (!ctx.activeUserId) throw new ForbiddenError();
        if (ctx.channel.code === DEFAULT_CHANNEL_CODE) throw new UserInputError('Choose a store first');
        const query = input.query?.trim() ?? '';
        if (!query || query.length > 400) throw new UserInputError('The query is 1 to 400 characters');
        const kind = KINDS[input.kind ?? 'WEB'];
        if (!kind) throw new UserInputError('kind is WEB, NEWS or IMAGES');
        const recency = input.recency ? RECENCY[input.recency] : undefined;
        const limit = input.limit ?? (kind === 'images' ? 8 : 5);
        if (!Number.isInteger(limit) || limit < 1 || limit > (kind === 'images' ? MAX_SHEET : 10)) {
            throw new UserInputError(`limit is 1 to ${kind === 'images' ? MAX_SHEET : 10}`);
        }
        const sites = (input.sites ?? []).slice(0, 10).map(site);
        const provider = this.router.searchProvider();
        if (!provider) throw new UserInputError("Web search isn't set up on this platform");
        await this.usage.use(ctx.channelId, 'search');
        let found;
        try {
            found = await provider.search({ query, kind, sites, recency, limit }, AbortSignal.timeout(25_000));
        } catch (error) {
            const failure = error instanceof SearchError ? error : new SearchError('failed', (error as Error).message);
            throw new UserInputError(FAILURES[failure.kind](failure.message));
        }
        await this.eventBus.publish(new WebResearchEvent(ctx, 'searched', { query, kind, provider: provider.label }));
        const images = found.images.slice(0, limit).map((image, index) => ({ number: index + 1, ...image }));
        return {
            query,
            provider: provider.label,
            results: found.results.slice(0, limit).map(trimmed),
            images,
            sheet: kind === 'images' && images.length ? await this.sheet(images.map(image => image.url)) : null,
        };
    }

    /** The image results as one numbered contact sheet, so the assistant can look at them all at once. */
    private async sheet(urls: string[]) {
        const thumbs = await Promise.all(
            urls.map(url =>
                fetchPublic(url, { accept: 'image/*', maxBytes: 4_000_000, timeoutMs: 6000 })
                    .then(response => sharp(response.body).resize(THUMB, THUMB, { fit: 'cover' }).jpeg({ quality: 75 }).toBuffer())
                    .catch(() => null),
            ),
        );
        if (!thumbs.some(Boolean)) return null;
        const rows = Math.ceil(urls.length / SHEET_COLUMNS);
        const width = SHEET_COLUMNS * THUMB;
        const height = rows * THUMB;
        const tiles = thumbs.flatMap((thumb, index) => {
            const left = (index % SHEET_COLUMNS) * THUMB;
            const top = Math.floor(index / SHEET_COLUMNS) * THUMB;
            const label = Buffer.from(
                `<svg width="44" height="32"><rect width="44" height="32" rx="6" fill="black" fill-opacity="0.75"/><text x="22" y="22" font-family="sans-serif" font-size="18" fill="white" text-anchor="middle">${index + 1}</text></svg>`,
            );
            return [...(thumb ? [{ input: thumb, left, top }] : []), { input: label, left: left + 6, top: top + 6 }];
        });
        const data = await sharp({ create: { width, height, channels: 3, background: '#e5e5e5' } }).composite(tiles).jpeg({ quality: 78 }).toBuffer();
        return { url: `data:image/jpeg;base64,${data.toString('base64')}`, width, height, mimeType: 'image/jpeg' };
    }
}
