import { Injectable } from '@nestjs/common';
import { AssetType } from '@vendure/common/lib/generated-types';
import { Asset, AssetService, ConfigService, EventBus, ID, Logger, RequestContext, UserInputError } from '@vendure/core';
import path from 'node:path';
import { AssistantPictureEvent } from '../../assistant/assistant.events';
import { AssistantFile, PictureMade } from '../../assistant/entities/assistant-file.entity';
import { AssistantFileService, assistantFileView, ChatOwner } from '../../assistant/services/assistant-file.service';
import { ASPECT_RATIOS, AspectRatio, EditJob, Picture, PictureErrorKind, PictureJob, PictureProvider, PictureRequest, PictureResult } from '../providers/picture-provider';
import { asPictureError, copyOf, finishPicture, fitPicture, runJob } from '../providers/picture-tools';
import { PictureRouter } from '../providers/router';

export const PICTURE_EDITS: Record<string, EditJob> = {
    REMOVE_BACKGROUND: 'remove-background',
    NEW_BACKGROUND: 'new-background',
    EXTEND: 'extend',
    UPSCALE: 'upscale',
    REPLACE: 'replace',
    RECOLOR: 'recolor',
};

const NEEDS: Record<EditJob, Array<'prompt' | 'find' | 'aspectRatio'>> = {
    'remove-background': [],
    'new-background': ['prompt'],
    extend: ['aspectRatio'],
    upscale: [],
    replace: ['find', 'prompt'],
    recolor: ['find', 'prompt'],
};

const SUFFIX: Record<EditJob, string> = {
    'remove-background': 'cutout',
    'new-background': 'new-setting',
    extend: 'extended',
    upscale: 'upscaled',
    replace: 'replaced',
    recolor: 'recoloured',
};

const EXTENSION: Record<Picture['type'], string> = { 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/png': 'png' };

const FAILURES: Record<PictureErrorKind, (reason: string) => string> = {
    refused: reason => `The picture provider refused this: ${reason}. Try describing it differently`,
    busy: () => 'The picture provider is busy. Try again in a minute',
    unavailable: reason => `Pictures can't be made right now: ${reason}`,
    failed: reason => `The picture couldn't be made: ${reason}`,
};

const MAX_TEXT = 2000;
const COPIES_PER_REQUEST = 4;
const perDay = () => Number(process.env.PICTURES_PER_STORE_PER_DAY || 50);

const slugOf = (text: string, size: number) =>
    text
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .slice(0, size)
        .replace(/^-+|-+$/g, '') || 'picture';

export interface GeneratePictureInput {
    prompt: string;
    aspectRatio?: string | null;
    count?: number | null;
    conversation?: string | null;
}

export interface EditPictureInput {
    source: { assetId?: ID | null; fileId?: ID | null };
    edit: string;
    prompt?: string | null;
    find?: string | null;
    aspectRatio?: string | null;
    conversation?: string | null;
}

interface Source {
    data: Buffer;
    name: string;
    ref: NonNullable<PictureMade['source']>;
}

@Injectable()
export class PictureService {
    private readonly copies = new WeakMap<object, number>();

    constructor(
        private router: PictureRouter,
        private files: AssistantFileService,
        private assets: AssetService,
        private configService: ConfigService,
        private eventBus: EventBus,
    ) {}

    abilities() {
        const jobs = this.router.jobs();
        return {
            generate: jobs.includes('generate'),
            edits: Object.entries(PICTURE_EDITS)
                .filter(([, job]) => jobs.includes(job))
                .map(([edit]) => edit),
        };
    }

    async generate(ctx: RequestContext, input: GeneratePictureInput) {
        const owner = await this.files.ownerFor(ctx, input.conversation);
        const prompt = this.text(input.prompt, 'prompt', true) as string;
        const aspectRatio = this.aspect(input.aspectRatio ?? '1:1');
        const count = input.count ?? 1;
        if (!Number.isInteger(count) || count < 1 || count > 3) {
            throw new UserInputError('count is 1 to 3');
        }
        await this.withinCap(owner, count);
        const provider = this.providerFor('generate');
        const result = await this.run(provider, { job: 'generate', prompt, aspectRatio, count });
        const pictures = await Promise.all(result.pictures.slice(0, count).map(finishPicture));
        const made: PictureMade = { job: 'generate', prompt, aspectRatio, ...this.madeBy(provider, result) };
        const name = slugOf(prompt, 40);
        const kept = await this.files.keepMade(
            owner,
            pictures.map((picture, index) => ({
                data: picture.data,
                mimeType: picture.type,
                name: `generated-${name}${pictures.length > 1 ? `-${index + 1}` : ''}.${EXTENSION[picture.type]}`,
            })),
            made,
        );
        await this.eventBus.publish(new AssistantPictureEvent(ctx, 'made', kept, made));
        return Promise.all(kept.map((file, index) => this.view(file, pictures[index])));
    }

    async edit(ctx: RequestContext, input: EditPictureInput) {
        const job = PICTURE_EDITS[input.edit];
        if (!job) {
            throw new UserInputError(`edit is one of ${Object.keys(PICTURE_EDITS).join(', ')}`);
        }
        const owner = await this.files.ownerFor(ctx, input.conversation);
        const prompt = this.text(input.prompt, 'prompt', NEEDS[job].includes('prompt'));
        const find = this.text(input.find, 'find', NEEDS[job].includes('find'));
        const aspectRatio = NEEDS[job].includes('aspectRatio') ? this.aspect(input.aspectRatio) : undefined;
        const source = await this.sourceOf(ctx, input.source);
        await this.withinCap(owner, 1);
        const provider = this.providerFor(job);
        const fitted = await fitPicture(source.data, provider.limits(job), { shrink: job !== 'upscale' });
        if (typeof fitted === 'string') {
            throw new UserInputError(`${source.name} ${fitted}`);
        }
        const result = await this.run(provider, { job, prompt, find, aspectRatio, picture: fitted });
        const picture = await finishPicture(result.pictures[0]);
        const made: PictureMade = {
            job,
            ...(prompt ? { prompt } : {}),
            ...(find ? { find } : {}),
            ...(aspectRatio ? { aspectRatio } : {}),
            ...this.madeBy(provider, result),
            source: source.ref,
        };
        const name = `${slugOf(path.parse(source.name).name, 60)}-${SUFFIX[job]}.${EXTENSION[picture.type]}`;
        const [file] = await this.files.keepMade(owner, [{ data: picture.data, mimeType: picture.type, name }], made);
        await this.eventBus.publish(new AssistantPictureEvent(ctx, 'edited', [file], made));
        return this.view(file, picture);
    }

    async copyOfAsset(ctx: RequestContext, asset: Asset) {
        if (asset.type !== AssetType.IMAGE) return null;
        const key: object = ctx.req ?? ctx;
        const seen = this.copies.get(key) ?? 0;
        if (seen >= COPIES_PER_REQUEST) return null;
        this.copies.set(key, seen + 1);
        const storage = this.configService.assetOptions.assetStorageStrategy;
        try {
            const copy = await copyOf(await storage.readFileToBuffer(asset.preview || asset.source));
            const file = ctx.req && storage.toAbsoluteUrl ? storage.toAbsoluteUrl(ctx.req, asset.preview) : asset.preview;
            return { ...copy, file };
        } catch (error) {
            Logger.warn(`Couldn't copy asset ${String(asset.id)}: ${String(error)}`, 'PictureService');
            return null;
        }
    }

    private madeBy(provider: PictureProvider, result: PictureResult) {
        return { provider: provider.name, label: provider.label, model: result.model, costCents: result.costCents };
    }

    private async view(file: AssistantFile, picture: Picture) {
        const shown = assistantFileView(file);
        return { file: shown, width: picture.width, height: picture.height, copy: { ...(await copyOf(picture.data)), file: shown.url } };
    }

    private async sourceOf(ctx: RequestContext, source: EditPictureInput['source'] | undefined): Promise<Source> {
        const assetId = source?.assetId ?? null;
        const fileId = source?.fileId ?? null;
        if ((assetId == null) === (fileId == null)) {
            throw new UserInputError('Give the picture to edit as assetId or fileId, not both');
        }
        if (assetId != null) {
            const asset = await this.assets.findOne(ctx, assetId);
            if (!asset) throw new UserInputError(`No asset ${String(assetId)} in this store`);
            if (asset.type !== AssetType.IMAGE) throw new UserInputError(`${asset.name} isn't a picture`);
            const data = await this.configService.assetOptions.assetStorageStrategy.readFileToBuffer(asset.source);
            return { data, name: asset.name, ref: { assetId: String(asset.id), name: asset.name } };
        }
        const found = await this.files.content(ctx, fileId as ID);
        if (!found) throw new UserInputError(`No file ${String(fileId)} in this chat`);
        if (!found.file.mimeType.startsWith('image/')) throw new UserInputError(`${found.file.name} isn't a picture`);
        return { data: found.data, name: found.file.name, ref: { fileId: String(found.file.id), name: found.file.name } };
    }

    private async withinCap(owner: ChatOwner, adding: number): Promise<void> {
        const made = await this.files.madeToday(owner.channelId);
        const cap = perDay();
        if (made + adding > cap) {
            throw new UserInputError(`This store has made ${made} of its ${cap} pictures in the last 24 hours. Try again later`);
        }
    }

    private providerFor(job: PictureJob): PictureProvider {
        const provider = this.router.providerFor(job);
        if (!provider) {
            throw new UserInputError(`${job === 'generate' ? 'Making pictures' : 'This edit'} isn't set up on this platform`);
        }
        return provider;
    }

    private async run(provider: PictureProvider, request: PictureRequest): Promise<PictureResult> {
        try {
            return await runJob(provider, request);
        } catch (error) {
            const failure = asPictureError(error);
            if (failure.kind !== 'refused') {
                Logger.warn(`${provider.name} ${request.job}: ${failure.kind}: ${failure.message}`, 'PictureService');
            }
            throw new UserInputError(FAILURES[failure.kind](failure.message));
        }
    }

    private text(value: string | null | undefined, field: string, required: boolean): string | undefined {
        const text = value?.trim();
        if (!text) {
            if (required) throw new UserInputError(`${field} is needed for this`);
            return undefined;
        }
        if (text.length > MAX_TEXT) throw new UserInputError(`${field} is at most ${MAX_TEXT} characters`);
        return text;
    }

    private aspect(value: string | null | undefined): AspectRatio {
        const ratio = value?.trim() ?? '';
        if (!(ASPECT_RATIOS as readonly string[]).includes(ratio)) {
            throw new UserInputError(`aspectRatio is one of ${ASPECT_RATIOS.join(', ')}`);
        }
        return ratio as AspectRatio;
    }
}
