export const PICTURE_JOBS = ['generate', 'remove-background', 'new-background', 'extend', 'upscale', 'replace', 'recolor'] as const;
export type PictureJob = (typeof PICTURE_JOBS)[number];
export type EditJob = Exclude<PictureJob, 'generate'>;

export const ASPECT_RATIOS = ['1:1', '3:2', '2:3', '4:5', '5:4', '16:9', '9:16', '21:9', '9:21'] as const;
export type AspectRatio = (typeof ASPECT_RATIOS)[number];

export const PICTURE_TYPES = ['image/png', 'image/jpeg', 'image/webp'] as const;
export type PictureType = (typeof PICTURE_TYPES)[number];

export interface PictureLimits {
    minSide: number;
    maxSide: number;
    maxPixels: number;
    maxAspect: number;
    types: PictureType[];
}

export interface Picture {
    data: Buffer;
    type: PictureType;
    width: number;
    height: number;
}

export interface PictureRequest {
    job: PictureJob;
    prompt?: string;
    find?: string;
    aspectRatio?: AspectRatio;
    count?: number;
    picture?: Picture;
}

export interface PictureResult {
    pictures: Buffer[];
    model: string;
    costCents: number;
}

export type PictureErrorKind = 'refused' | 'busy' | 'unavailable' | 'failed';

export class PictureError extends Error {
    constructor(
        readonly kind: PictureErrorKind,
        message: string,
    ) {
        super(message);
        this.name = 'PictureError';
    }
}

export interface PictureProvider {
    readonly name: string;
    readonly label: string;
    jobs(): PictureJob[];
    limits(job: PictureJob): PictureLimits;
    run(request: PictureRequest, signal: AbortSignal): Promise<PictureResult>;
}
