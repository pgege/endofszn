import sharp from 'sharp';
import { AspectRatio, Picture, PictureError, PictureLimits, PictureProvider, PictureRequest, PictureResult, PictureType } from './picture-provider';

const TOTAL_MS = 50_000;
const ATTEMPT_MS = 40_000;
const RETRY_FLOOR_MS = 12_000;
const MAX_RESULT_BYTES = 18_000_000;
const SHARP_TYPE: Record<string, PictureType> = { png: 'image/png', jpeg: 'image/jpeg', webp: 'image/webp' };

export interface PictureFacts {
    format?: string;
    width: number;
    height: number;
    hasAlpha: boolean;
    turned: boolean;
}

export function ratioOf(aspect: AspectRatio): number {
    const [width, height] = aspect.split(':').map(Number);
    return width / height;
}

export function sizeFor(aspect: AspectRatio, pixels = 1_048_576, multiple = 64): { width: number; height: number } {
    const ratio = ratioOf(aspect);
    const height = Math.sqrt(pixels / ratio);
    const round = (value: number) => Math.max(multiple, Math.round(value / multiple) * multiple);
    return { width: round(height * ratio), height: round(height) };
}

export function paddingFor(width: number, height: number, aspect: AspectRatio): { left: number; right: number; up: number; down: number } {
    const target = ratioOf(aspect);
    if (target >= width / height) {
        const extra = Math.max(0, Math.round(height * target) - width);
        return { left: Math.floor(extra / 2), right: Math.ceil(extra / 2), up: 0, down: 0 };
    }
    const extra = Math.max(0, Math.round(width / target) - height);
    return { left: 0, right: 0, up: Math.floor(extra / 2), down: Math.ceil(extra / 2) };
}

export async function factsOf(data: Buffer): Promise<PictureFacts | undefined> {
    try {
        const meta = await sharp(data).metadata();
        if (!meta.width || !meta.height) return undefined;
        const orientation = meta.orientation ?? 1;
        const swapped = orientation >= 5;
        return {
            format: meta.format,
            width: swapped ? meta.height : meta.width,
            height: swapped ? meta.width : meta.height,
            hasAlpha: !!meta.hasAlpha,
            turned: orientation !== 1,
        };
    } catch {
        return undefined;
    }
}

export async function fitPicture(data: Buffer, limits: PictureLimits, options: { shrink: boolean }): Promise<Picture | string> {
    const facts = await factsOf(data);
    if (!facts) return "isn't a picture that can be read";
    const { width, height } = facts;
    const aspect = Math.max(width, height) / Math.min(width, height);
    if (aspect > limits.maxAspect) return `is too long and thin for this edit (at most ${limits.maxAspect}:1)`;
    if (Math.min(width, height) < limits.minSide) return `is too small for this edit (at least ${limits.minSide} px a side)`;
    const scale = Math.min(1, limits.maxSide / Math.max(width, height), Math.sqrt(limits.maxPixels / (width * height)));
    if (scale < 1 && !options.shrink) {
        return `is already large for this edit (it takes pictures up to ${limits.maxSide} px a side and ${(limits.maxPixels / 1_000_000).toFixed(1)} megapixels)`;
    }
    const target = { width: Math.floor(width * scale), height: Math.floor(height * scale) };
    if (Math.min(target.width, target.height) < limits.minSide) return `is too long and thin for this edit (at most ${limits.maxAspect}:1)`;
    const keepAlpha = facts.hasAlpha && !(await sharp(data).stats()).isOpaque;
    const type: PictureType = keepAlpha || !limits.types.includes('image/jpeg') ? (limits.types.includes('image/png') ? 'image/png' : 'image/webp') : 'image/jpeg';
    if (scale === 1 && !facts.turned && SHARP_TYPE[facts.format ?? ''] === type) return { data, type, width, height };
    let image = sharp(data).rotate();
    if (scale < 1) image = image.resize(target.width, target.height, { fit: 'fill' });
    const encoded =
        type === 'image/jpeg'
            ? image.flatten({ background: '#ffffff' }).jpeg({ quality: 95 })
            : type === 'image/png'
              ? image.png()
              : image.webp({ quality: 95, alphaQuality: 100 });
    const { data: out, info } = await encoded.toBuffer({ resolveWithObject: true });
    return { data: out, type, width: info.width, height: info.height };
}

export async function finishPicture(data: Buffer): Promise<Picture> {
    const facts = await factsOf(data);
    if (!facts) throw new PictureError('failed', "The provider's picture couldn't be read");
    const transparent = facts.hasAlpha && !(await sharp(data).stats()).isOpaque;
    const encode = (quality: number) =>
        transparent
            ? sharp(data).rotate().webp({ quality, alphaQuality: 100 })
            : sharp(data).rotate().flatten({ background: '#ffffff' }).jpeg({ quality, mozjpeg: true });
    let { data: out, info } = await encode(90).toBuffer({ resolveWithObject: true });
    if (out.length > MAX_RESULT_BYTES) ({ data: out, info } = await encode(72).toBuffer({ resolveWithObject: true }));
    return { data: out, type: transparent ? 'image/webp' : 'image/jpeg', width: info.width, height: info.height };
}

export async function copyOf(data: Buffer, max = 1024): Promise<{ url: string; width: number; height: number; mimeType: PictureType }> {
    const facts = await factsOf(data);
    const transparent = !!facts?.hasAlpha && !(await sharp(data).stats()).isOpaque;
    const image = sharp(data).rotate().resize(max, max, { fit: 'inside', withoutEnlargement: true });
    const mimeType: PictureType = transparent ? 'image/webp' : 'image/jpeg';
    const { data: out, info } = await (transparent ? image.webp({ quality: 80 }) : image.flatten({ background: '#ffffff' }).jpeg({ quality: 80 })).toBuffer({
        resolveWithObject: true,
    });
    return { url: `data:${mimeType};base64,${out.toString('base64')}`, width: info.width, height: info.height, mimeType };
}

export function asPictureError(error: unknown): PictureError {
    if (error instanceof PictureError) return error;
    const name = (error as { name?: unknown } | null)?.name;
    if (name === 'TimeoutError' || name === 'AbortError') return new PictureError('failed', 'The picture took too long to make');
    return new PictureError('failed', error instanceof Error ? error.message : String(error));
}

export async function runJob(provider: PictureProvider, request: PictureRequest): Promise<PictureResult> {
    const deadline = Date.now() + TOTAL_MS;
    for (let attempt = 1; ; attempt++) {
        try {
            const result = await provider.run(request, AbortSignal.timeout(Math.min(ATTEMPT_MS, deadline - Date.now())));
            if (!result.pictures.length) throw new PictureError('failed', 'The provider sent no picture back');
            return result;
        } catch (error) {
            const failure = asPictureError(error);
            if (failure.kind !== 'busy' || attempt >= 2 || deadline - Date.now() < RETRY_FLOOR_MS) throw failure;
            await new Promise(resolve => setTimeout(resolve, 1500));
        }
    }
}
