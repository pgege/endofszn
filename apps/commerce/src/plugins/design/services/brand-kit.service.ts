import { BrandKit, brandKitFrom } from '@endofszn/storefront-design';
import { Injectable } from '@nestjs/common';
import { Asset, AssetService, isGraphQlErrorResult, RequestContext, StoredMediaUpload, UserInputError } from '@vendure/core';
import { Readable } from 'node:stream';
import { storeChannelOf } from '../../checkout/services/store-checkout-settings.service';
import { fetchPublic, PublicFetchError } from './public-fetch';

const PICTURES: Record<string, { extension: string; matches: (bytes: Buffer) => boolean }> = {
    'image/png': { extension: 'png', matches: bytes => bytes.subarray(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47])) },
    'image/jpeg': { extension: 'jpg', matches: bytes => bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff },
    'image/gif': { extension: 'gif', matches: bytes => bytes.subarray(0, 4).toString('latin1') === 'GIF8' },
    'image/webp': { extension: 'webp', matches: bytes => bytes.subarray(0, 4).toString('latin1') === 'RIFF' && bytes.subarray(8, 12).toString('latin1') === 'WEBP' },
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
    constructor(private assets: AssetService) {}

    async fromWebsite(ctx: RequestContext, url: string): Promise<BrandKitView> {
        storeChannelOf(ctx);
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

    async importImage(ctx: RequestContext, url: string, name?: string | null): Promise<Asset> {
        storeChannelOf(ctx);
        const image = await read(fetchPublic(url, { accept: Object.keys(PICTURES).join(','), maxBytes: 5_000_000, timeoutMs: 8000 }));
        const type = image.contentType.split(';')[0].trim().toLowerCase();
        const picture = PICTURES[type];
        if (!picture || !picture.matches(image.body)) {
            throw new UserInputError('Only PNG, JPEG, WebP and GIF pictures can be imported');
        }
        const base =
            (name?.trim() || decodeURIComponent(new URL(image.url).pathname.split('/').pop() ?? '').replace(/\.[a-z0-9]+$/i, '') || 'brand-image')
                .toLowerCase()
                .replace(/[^a-z0-9]+/g, '-')
                .replace(/^-|-$/g, '')
                .slice(0, 60) || 'brand-image';
        const asset = await this.assets.create(ctx, {
            file: { filename: `${base}.${picture.extension}`, mimetype: type, createReadStream: () => Readable.from([image.body]) } satisfies StoredMediaUpload,
        });
        if (isGraphQlErrorResult(asset)) {
            throw new UserInputError(`The picture can't be added to the store: ${asset.message}`);
        }
        return asset;
    }
}
