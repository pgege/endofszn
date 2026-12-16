import { BrandKit, brandKitFrom, brandKitFromRendered } from '@endofszn/store-brand';
import { Injectable } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { Asset, AssetService, isGraphQlErrorResult, RequestContext, StoredMediaUpload, UserInputError } from '@vendure/core';
import { Readable } from 'node:stream';
import sharp from 'sharp';
import { storeChannelOf } from '../../checkout/services/store-checkout-settings.service';
import { PageRenderService } from '../../web/services/page-render.service';
import { fetchPublic, PublicFetchError } from './public-fetch';

const PICTURES: Record<string, { extension: string; matches: (bytes: Buffer) => boolean }> = {
    'image/png': { extension: 'png', matches: bytes => bytes.subarray(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47])) },
    'image/jpeg': { extension: 'jpg', matches: bytes => bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff },
    'image/gif': { extension: 'gif', matches: bytes => bytes.subarray(0, 4).toString('latin1') === 'GIF8' },
    'image/webp': { extension: 'webp', matches: bytes => bytes.subarray(0, 4).toString('latin1') === 'RIFF' && bytes.subarray(8, 12).toString('latin1') === 'WEBP' },
};

/** Pictures the store can't keep as they are: an SVG becomes a PNG (logos are often SVG), an AVIF a WebP. */
const CONVERTED: Record<string, { matches: (bytes: Buffer) => boolean; convert: (bytes: Buffer) => Promise<{ body: Buffer; type: string }> }> = {
    'image/svg+xml': {
        matches: bytes => /^\s*(<\?xml[^>]*>\s*)?(<!--[\s\S]*?-->\s*)*(<!doctype svg[^>]*>\s*)?<svg[\s>]/i.test(bytes.subarray(0, 2000).toString('utf8')),
        convert: async bytes => ({ body: await sharp(bytes, { density: 300 }).resize({ width: 1200, height: 1200, fit: 'inside', withoutEnlargement: false }).png().toBuffer(), type: 'image/png' }),
    },
    'image/avif': {
        matches: bytes => bytes.subarray(4, 12).toString('latin1') === 'ftypavif',
        convert: async bytes => ({ body: await sharp(bytes).webp({ quality: 90 }).toBuffer(), type: 'image/webp' }),
    },
};


export type BrandKitView = BrandKit & { url: string };

async function read<T>(work: Promise<T>): Promise<T> {
    try {
        return await work;
    } catch (error) {
        throw new UserInputError(error instanceof PublicFetchError ? error.message : "The website couldn't be read");
    }
}

@Injectable()
export class BrandKitService {
    constructor(
        private assets: AssetService,
        private moduleRef: ModuleRef,
    ) {}

    /** Renders the site in a browser when the web plugin has one, so JavaScript sites work; otherwise reads its code. */
    async fromWebsite(ctx: RequestContext, url: string): Promise<BrandKitView> {
        storeChannelOf(ctx);
        const renderer = this.renderer();
        const rendered = renderer ? await renderer.render(ctx, url).catch(() => null) : null;
        if (rendered) {
            const kit = brandKitFromRendered(rendered);
            if (kit.colors.length || kit.neutrals.length) return { url: rendered.url, ...kit };
        }
        return this.fromCode(url);
    }

    /** The web plugin's renderer, found at run time: the brand plugin can't import the web plugin's module (cycle). */
    private renderer(): PageRenderService | null {
        try {
            return this.moduleRef.get(PageRenderService, { strict: false });
        } catch {
            return null;
        }
    }

    private async fromCode(url: string): Promise<BrandKitView> {
        const page = await read(fetchPublic(url, { accept: 'text/html,application/xhtml+xml', maxBytes: 1_500_000, timeoutMs: 5000 }));
        if (!/html/i.test(page.contentType)) {
            throw new UserInputError("That address isn't a web page");
        }
        const html = page.body.toString('utf8');
        const { stylesheets } = brandKitFrom(html, [], page.url);
        const css = await Promise.all(
            stylesheets.map(href =>
                fetchPublic(href, { accept: 'text/css', maxBytes: 400_000, timeoutMs: 3000 })
                    .then(response => response.body.toString('utf8'))
                    .catch(() => ''),
            ),
        );
        return { url: page.url, ...brandKitFrom(html, css, page.url) };
    }

    async importAssetFromUrl(ctx: RequestContext, url: string, name?: string | null): Promise<Asset> {
        storeChannelOf(ctx);
        const image = await read(fetchPublic(url, { accept: [...Object.keys(PICTURES), ...Object.keys(CONVERTED)].join(','), maxBytes: 5_000_000, timeoutMs: 8000 }));
        let type = image.contentType.split(';')[0].trim().toLowerCase();
        const converted = CONVERTED[type] ?? Object.values(CONVERTED).find(candidate => candidate.matches(image.body));
        if (converted?.matches(image.body)) {
            try {
                const out = await converted.convert(image.body);
                image.body = out.body;
                type = out.type;
            } catch {
                throw new UserInputError("That picture couldn't be read");
            }
        }
        const picture = PICTURES[type];
        if (!picture || !picture.matches(image.body)) {
            throw new UserInputError('Only PNG, JPEG, WebP, GIF, SVG and AVIF pictures can be imported');
        }
        const base =
            (name?.trim() || decodeURIComponent(new URL(image.url).pathname.split('/').pop() ?? '').replace(/\.[a-z0-9]+$/i, '') || 'picture')
                .toLowerCase()
                .replace(/[^a-z0-9]+/g, '-')
                .replace(/^-|-$/g, '')
                .slice(0, 60) || 'picture';
        const asset = await this.assets.create(ctx, {
            file: { filename: `${base}.${picture.extension}`, mimetype: type, createReadStream: () => Readable.from([image.body]) } satisfies StoredMediaUpload,
        });
        if (isGraphQlErrorResult(asset)) {
            throw new UserInputError(`The picture can't be added to the store: ${asset.message}`);
        }
        return asset;
    }
}
