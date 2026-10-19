import { createHash } from 'node:crypto';
import sharp from 'sharp';
import { PICTURE_JOBS, PictureError, PictureJob, PictureLimits, PictureProvider, PictureRequest, PictureResult } from './picture-provider';
import { paddingFor, sizeFor } from './picture-tools';

const LIMITS: PictureLimits = { minSide: 16, maxSide: 4096, maxPixels: 16_777_216, maxAspect: 3, types: ['image/png', 'image/jpeg', 'image/webp'] };
const MODEL = 'local-test-drawing';

const hueOf = (text: string) => Math.round((createHash('sha256').update(text).digest()[0] / 255) * 359);

function backdrop(width: number, height: number, seed: string): Buffer {
    const hue = hueOf(seed);
    return Buffer.from(
        `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">` +
            `<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1">` +
            `<stop offset="0" stop-color="hsl(${hue},55%,72%)"/><stop offset="1" stop-color="hsl(${(hue + 40) % 360},45%,38%)"/>` +
            `</linearGradient></defs><rect width="100%" height="100%" fill="url(#g)"/>` +
            `<circle cx="${width / 2}" cy="${height / 2}" r="${Math.min(width, height) / 4}" fill="hsl(${(hue + 180) % 360},60%,55%)"/></svg>`,
    );
}

function oval(width: number, height: number): Buffer {
    return Buffer.from(
        `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">` +
            `<ellipse cx="${width / 2}" cy="${height / 2}" rx="${width * 0.36}" ry="${height * 0.42}" fill="#fff"/></svg>`,
    );
}

async function cutout(data: Buffer, width: number, height: number): Promise<Buffer> {
    return sharp(data).ensureAlpha().composite([{ input: oval(width, height), blend: 'dest-in' }]).png().toBuffer();
}

export class LocalProvider implements PictureProvider {
    readonly name = 'local';
    readonly label = 'Test pictures drawn locally';

    jobs(): PictureJob[] {
        return [...PICTURE_JOBS];
    }

    limits(): PictureLimits {
        return LIMITS;
    }

    async run(request: PictureRequest, signal: AbortSignal): Promise<PictureResult> {
        if (request.prompt === 'test:refuse') throw new PictureError('refused', 'The local test provider refused it, as asked');
        if (request.prompt === 'test:busy') throw new PictureError('busy', 'The local test provider is busy, as asked');
        const pictures = await this.draw(request);
        if (signal.aborted) throw new PictureError('failed', 'The picture took too long to make');
        return { pictures, model: MODEL, costCents: 0 };
    }

    private async draw(request: PictureRequest): Promise<Buffer[]> {
        if (request.job === 'generate') {
            const { width, height } = sizeFor(request.aspectRatio ?? '1:1');
            const count = Math.min(Math.max(request.count ?? 1, 1), 3);
            return Promise.all(Array.from({ length: count }, (_, index) => sharp(backdrop(width, height, `${request.prompt}#${index}`)).png().toBuffer()));
        }
        const picture = request.picture;
        if (!picture) throw new PictureError('failed', 'There was no picture to edit');
        const { data, width, height } = picture;
        switch (request.job) {
            case 'remove-background':
                return [await cutout(data, width, height)];
            case 'new-background': {
                const subject = await cutout(data, width, height);
                return [await sharp(backdrop(width, height, request.prompt ?? '')).composite([{ input: subject }]).png().toBuffer()];
            }
            case 'extend': {
                const padding = paddingFor(width, height, request.aspectRatio ?? '1:1');
                if (Object.values(padding).every(side => side === 0)) throw new PictureError('failed', 'The picture already has that shape');
                const { dominant } = await sharp(data).stats();
                return [
                    await sharp(data)
                        .extend({ top: padding.up, bottom: padding.down, left: padding.left, right: padding.right, background: { ...dominant, alpha: 1 } })
                        .png()
                        .toBuffer(),
                ];
            }
            case 'upscale': {
                const scale = Math.min(4, LIMITS.maxSide / Math.max(width, height));
                return [await sharp(data).resize(Math.round(width * scale), Math.round(height * scale)).png().toBuffer()];
            }
            case 'replace':
            case 'recolor':
                return [await sharp(data).modulate({ hue: hueOf(`${request.find}:${request.prompt}`), saturation: 1.2 }).png().toBuffer()];
        }
    }
}
