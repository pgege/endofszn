import { BedrockRuntimeClient, InvokeModelCommand } from '@aws-sdk/client-bedrock-runtime';
import { EditJob, PICTURE_JOBS, PictureError, PictureJob, PictureLimits, PictureProvider, PictureRequest, PictureResult } from './picture-provider';
import { paddingFor } from './picture-tools';

const EDIT_MODELS: Record<EditJob, string> = {
    'remove-background': 'us.stability.stable-image-remove-background-v1:0',
    'new-background': 'us.stability.stable-image-inpaint-v1:0',
    extend: 'us.stability.stable-outpaint-v1:0',
    upscale: 'us.stability.stable-fast-upscale-v1:0',
    replace: 'us.stability.stable-image-search-replace-v1:0',
    recolor: 'us.stability.stable-image-search-recolor-v1:0',
};

const EDIT_CENTS: Record<EditJob, number> = { 'remove-background': 7, 'new-background': 14, extend: 6, upscale: 3, replace: 7, recolor: 7 };

const GENERATE_CENTS: Array<[RegExp, number]> = [
    [/stable-image-ultra/, 14],
    [/stable-image-core/, 4],
    [/sd3-5-large/, 8],
];

const TYPES: PictureLimits['types'] = ['image/png', 'image/jpeg', 'image/webp'];
const EDIT_LIMITS: PictureLimits = { minSide: 64, maxSide: 4096, maxPixels: 9_437_184, maxAspect: 2.5, types: TYPES };
const UPSCALE_LIMITS: PictureLimits = { minSide: 32, maxSide: 1536, maxPixels: 1_048_576, maxAspect: 2.5, types: TYPES };
const MAX_PADDING = 2000;

const BUSY = new Set(['ThrottlingException', 'ServiceUnavailableException', 'ModelNotReadyException', 'TooManyRequestsException', 'InternalServerException']);
const UNAVAILABLE = new Set([
    'AccessDeniedException',
    'ResourceNotFoundException',
    'UnrecognizedClientException',
    'CredentialsProviderError',
    'ExpiredTokenException',
    'InvalidSignatureException',
]);

interface StabilityAnswer {
    images?: string[];
    finish_reasons?: Array<string | null>;
}

function failureOf(error: unknown): PictureError {
    const name = (error as { name?: unknown } | null)?.name;
    const kind = typeof name === 'string' ? name : '';
    const message = error instanceof Error ? error.message : String(error);
    if (kind === 'AbortError' || kind === 'TimeoutError') return new PictureError('failed', 'Stability took too long');
    if (BUSY.has(kind)) return new PictureError('busy', 'Stability is busy');
    if (UNAVAILABLE.has(kind) || /could not load credentials/i.test(message)) {
        return new PictureError('unavailable', `Stability on Bedrock isn't set up for this platform (${kind || message})`);
    }
    if (/moderat|flagged|filter|safety/i.test(message)) return new PictureError('refused', "Stability's safety filter stopped it");
    return new PictureError('failed', message.slice(0, 300));
}

export class BedrockStabilityProvider implements PictureProvider {
    readonly name = 'bedrock-stability';
    readonly label = 'Stability AI on Amazon Bedrock';
    private readonly model = process.env.BEDROCK_PICTURE_MODEL || 'stability.stable-image-ultra-v1:1';
    private readonly edits = new BedrockRuntimeClient({ region: process.env.BEDROCK_REGION || process.env.AWS_REGION || 'us-east-1', maxAttempts: 1 });
    private readonly generator = new BedrockRuntimeClient({ region: process.env.BEDROCK_PICTURE_REGION || 'us-west-2', maxAttempts: 1 });

    jobs(): PictureJob[] {
        return [...PICTURE_JOBS];
    }

    limits(job: PictureJob): PictureLimits {
        return job === 'upscale' ? UPSCALE_LIMITS : EDIT_LIMITS;
    }

    async run(request: PictureRequest, signal: AbortSignal): Promise<PictureResult> {
        if (request.job === 'generate') {
            const count = Math.min(Math.max(request.count ?? 1, 1), 3);
            const body = { prompt: request.prompt, aspect_ratio: request.aspectRatio ?? '1:1', output_format: 'png' };
            const pictures = await Promise.all(Array.from({ length: count }, () => this.invoke(this.generator, this.model, body, signal)));
            const cents = GENERATE_CENTS.find(([pattern]) => pattern.test(this.model))?.[1] ?? 14;
            return { pictures, model: this.model, costCents: count * cents };
        }
        const picture = request.picture;
        if (!picture) throw new PictureError('failed', 'There was no picture to edit');
        const image = picture.data.toString('base64');
        const job = request.job;
        const done = (data: Buffer, model = EDIT_MODELS[job]): PictureResult => ({ pictures: [data], model, costCents: EDIT_CENTS[job] });
        switch (job) {
            case 'remove-background':
                return done(await this.invoke(this.edits, EDIT_MODELS[job], { image, output_format: 'png' }, signal));
            case 'new-background': {
                const cutout = await this.invoke(this.edits, EDIT_MODELS['remove-background'], { image, output_format: 'png' }, signal);
                const body = { image: cutout.toString('base64'), prompt: request.prompt, grow_mask: 3, output_format: 'png' };
                return done(await this.invoke(this.edits, EDIT_MODELS[job], body, signal), `${EDIT_MODELS['remove-background']} + ${EDIT_MODELS[job]}`);
            }
            case 'extend': {
                const padding = paddingFor(picture.width, picture.height, request.aspectRatio ?? '1:1');
                if (Object.values(padding).every(side => side === 0)) throw new PictureError('failed', 'The picture already has that shape');
                if (Object.values(padding).some(side => side > MAX_PADDING)) {
                    throw new PictureError('failed', `Stability adds at most ${MAX_PADDING} px a side; choose a shape closer to the picture's`);
                }
                const body = { image, ...padding, ...(request.prompt ? { prompt: request.prompt } : {}), output_format: 'png' };
                return done(await this.invoke(this.edits, EDIT_MODELS[job], body, signal));
            }
            case 'upscale':
                return done(await this.invoke(this.edits, EDIT_MODELS[job], { image, output_format: 'webp' }, signal));
            case 'replace':
                return done(await this.invoke(this.edits, EDIT_MODELS[job], { image, prompt: request.prompt, search_prompt: request.find, output_format: 'png' }, signal));
            case 'recolor':
                return done(await this.invoke(this.edits, EDIT_MODELS[job], { image, prompt: request.prompt, select_prompt: request.find, output_format: 'png' }, signal));
        }
    }

    private async invoke(client: BedrockRuntimeClient, modelId: string, body: Record<string, unknown>, signal: AbortSignal): Promise<Buffer> {
        let answer: StabilityAnswer;
        try {
            const response = await client.send(
                new InvokeModelCommand({ modelId, contentType: 'application/json', accept: 'application/json', body: JSON.stringify(body) }),
                { abortSignal: signal },
            );
            answer = JSON.parse(Buffer.from(response.body).toString('utf8')) as StabilityAnswer;
        } catch (error) {
            throw failureOf(error);
        }
        const reason = answer.finish_reasons?.find(Boolean);
        if (reason) throw new PictureError('refused', `Stability's safety filter stopped it (${reason})`);
        const image = answer.images?.[0];
        if (!image) throw new PictureError('failed', 'Stability sent no picture back');
        return Buffer.from(image, 'base64');
    }
}
