import { Injectable } from '@nestjs/common';
import { DEFAULT_CHANNEL_CODE } from '@vendure/common/lib/shared-constants';
import {
    Asset,
    AssetService,
    CollectionService,
    ConfigService,
    EventBus,
    ForbiddenError,
    ID,
    idsAreEqual,
    isGraphQlErrorResult,
    Permission,
    ProductService,
    ProductVariantService,
    RequestContext,
    StoredMediaUpload,
    TransactionalConnection,
    UserInputError,
} from '@vendure/core';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { Readable } from 'node:stream';
import sharp from 'sharp';
import { LessThan, MoreThan } from 'typeorm';
import { AssistantFileEvent, AssistantPictureEvent } from '../assistant.events';
import { AssistantFile, PictureMade } from '../entities/assistant-file.entity';
import { LocalUploadParts } from '../api/assistant-uploads.controller';
import { AssistantSessionService } from './assistant-session.service';
import { FileTransfer, LocalFileTransfer, rawStream, S3FileTransfer } from './file-transfer';

export const ASSISTANT_FILES_ROUTE = 'api/commerce/assistant-files';

const ASSISTANT_STRATEGY = 'endofszn-assistant';
const UPLOADS_PER_HOUR = 30;
/** Files the assistant adds to chats (eos files add), per person an hour. */
const OUTPUTS_PER_HOUR = 120;
const MB = 1024 * 1024;
const maxUploadBytes = () => Number(process.env.ASSISTANT_FILE_MAX_MB || 500) * MB;
const storeQuotaBytes = () => Number(process.env.ASSISTANT_FILES_GB_PER_STORE || 10) * 1024 * MB;

/**
 * How the model reads a kind of file when it's attached: pictures as a resized copy, documents (Bedrock's limit is
 * 4.5 MB a document) and text whole up to `wholeBytes`. Anything bigger is worked with in the files sandbox
 * (files_run), and the model is given a note saying so.
 */
interface FileType {
    mimeType: string;
    reads: 'image' | 'document' | 'text' | 'archive';
    wholeBytes: number;
    signature?: RegExp;
}

const image = (mimeType: string, signature: RegExp): FileType => ({ mimeType, reads: 'image', wholeBytes: 50 * MB, signature });
const document = (mimeType: string, signature?: RegExp): FileType => ({ mimeType, reads: 'document', wholeBytes: 4_500_000, signature });
const text = (mimeType: string): FileType => ({ mimeType, reads: 'text', wholeBytes: 200_000 });
// The model can't read an archive: it's always unpacked in the files sandbox.
const archive = (mimeType: string, signature: RegExp): FileType => ({ mimeType, reads: 'archive', wholeBytes: 0, signature });

const FILE_TYPES: Record<string, FileType> = {
    png: image('image/png', /^\x89PNG\r\n\x1a\n/),
    jpg: image('image/jpeg', /^\xff\xd8\xff/),
    jpeg: image('image/jpeg', /^\xff\xd8\xff/),
    gif: image('image/gif', /^GIF8[79]a/),
    webp: image('image/webp', /^RIFF[\s\S]{4}WEBP/),
    pdf: document('application/pdf', /^%PDF-/),
    csv: text('text/csv'),
    txt: text('text/plain'),
    md: text('text/markdown'),
    doc: document('application/msword', /^\xd0\xcf\x11\xe0/),
    docx: document('application/vnd.openxmlformats-officedocument.wordprocessingml.document', /^PK\x03\x04/),
    xls: document('application/vnd.ms-excel', /^\xd0\xcf\x11\xe0/),
    xlsx: document('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', /^PK\x03\x04/),
    zip: archive('application/zip', /^PK\x03\x04/),
};

export const ASSISTANT_FILE_EXTENSIONS = Object.keys(FILE_TYPES);

export function assistantFileUrl(id: ID): string {
    return `/${ASSISTANT_FILES_ROUTE}/${String(id)}`;
}

function typeOf(file: Pick<AssistantFile, 'name'>): FileType | undefined {
    return FILE_TYPES[path.extname(file.name).slice(1).toLowerCase()];
}

/** The type a file's name says, for files the sandbox writes; files of other kinds are kept as binary. */
export function mimeTypeFor(name: string): string {
    const known = typeOf({ name });
    if (known) return known.mimeType;
    const extension = path.extname(name).slice(1).toLowerCase();
    return { json: 'application/json', zip: 'application/zip', svg: 'image/svg+xml', html: 'text/html', pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation' }[extension] ?? 'application/octet-stream';
}

/** Whether the model reads the file whole when it's attached; otherwise it's worked with in the files sandbox. */
export function readsWhole(file: Pick<AssistantFile, 'name' | 'size' | 'mimeType'>): boolean {
    const type = typeOf(file);
    return !!type && file.size <= type.wholeBytes;
}

export function assistantFileView(file: AssistantFile) {
    const whole = readsWhole(file);
    return {
        id: file.id,
        name: file.name,
        mimeType: file.mimeType,
        size: file.size,
        url: assistantFileUrl(file.id),
        status: file.status,
        assistantUrl: `${assistantFileUrl(file.id)}?for=assistant`,
        assistantMimeType: whole ? (typeOf(file)?.reads === 'image' ? 'image/jpeg' : file.mimeType) : 'text/plain',
    };
}

/** The file's name in the files sandbox (files/<name>): its own name, made safe for a shell. */
export function sandboxName(file: Pick<AssistantFile, 'name'> & { id?: ID }): string {
    const safe = file.name.replace(/[^\w.\- ()+&,]/g, '_').replace(/^\.+/, '_');
    return safe || `file-${String(file.id ?? '')}`;
}

/** What the model is given for a file too big to read whole. */
export function sandboxNote(file: Pick<AssistantFile, 'name' | 'size' | 'mimeType'>): string {
    const size = file.size >= MB ? `${(file.size / MB).toFixed(1)} MB` : `${Math.ceil(file.size / 1024)} KB`;
    return (
        `${file.name} (${file.mimeType}, ${size}) ${typeOf(file)?.reads === 'archive' ? "is a zip archive, which can't be shown to you" : 'is too large to show you whole'}. ` +
        `It's at files/${sandboxName(file)} in this chat's files sandbox: work with it with files_run (follow work-with-files).`
    );
}

export interface ChatOwner {
    userId: ID;
    channelId: ID;
    conversation: string;
}

export interface PicturePlace {
    productId?: ID | null;
    variantId?: ID | null;
    collectionId?: ID | null;
    featured?: boolean | null;
}

/** A file in a GraphQL multipart upload (graphql-upload's FileUpload). */
export interface UploadedFile {
    filename: string;
    mimetype: string;
    createReadStream(): Readable;
}

async function readUpTo(stream: Readable, limit: number): Promise<Buffer | null> {
    const chunks: Buffer[] = [];
    let total = 0;
    for await (const chunk of stream) {
        total += (chunk as Buffer).length;
        if (total > limit) {
            stream.destroy();
            return null;
        }
        chunks.push(chunk as Buffer);
    }
    return Buffer.concat(chunks);
}

@Injectable()
export class AssistantFileService {
    constructor(
        private connection: TransactionalConnection,
        private configService: ConfigService,
        private assetService: AssetService,
        private assistants: AssistantSessionService,
        private eventBus: EventBus,
        private productService: ProductService,
        private productVariantService: ProductVariantService,
        private collectionService: CollectionService,
        private localParts: LocalUploadParts,
    ) {}

    private transferInstance?: FileTransfer;

    /** S3 on AWS (COMMERCE_ASSET_BUCKET), commerce's own signed upload route locally. */
    transfer(): FileTransfer {
        if (!this.transferInstance) {
            const bucket = process.env.COMMERCE_ASSET_BUCKET;
            this.transferInstance = bucket
                ? new S3FileTransfer(bucket)
                : new LocalFileTransfer(this.localParts, (process.env.FILES_SANDBOX_COMMERCE_URL || 'http://host.docker.internal:3101').replace(/\/$/, ''));
        }
        return this.transferInstance;
    }

    async startUpload(ctx: RequestContext, input: { conversation: string; name: string; size: number }) {
        const userId = ctx.activeUserId;
        if (!userId || ctx.session?.authenticationStrategy === ASSISTANT_STRATEGY) {
            throw new ForbiddenError();
        }
        if (ctx.channel.code === DEFAULT_CHANNEL_CODE) {
            throw new UserInputError('Choose a store before attaching files');
        }
        const chat = input.conversation.trim();
        if (!chat || chat.length > 200) {
            throw new UserInputError('A conversation ID is 1 to 200 characters');
        }
        const name = path.basename(input.name).replace(/[\u0000-\u001f/\\]/g, '').slice(0, 255);
        const type = typeOf({ name });
        if (!name || !type) {
            throw new UserInputError('The assistant reads pictures (PNG, JPEG, GIF, WebP), PDFs, CSV, text, Markdown, Word and Excel files, and zip archives of them');
        }
        if (!Number.isInteger(input.size) || input.size < 1) {
            throw new UserInputError(`${name} is empty`);
        }
        if (input.size > maxUploadBytes()) {
            throw new UserInputError(`${name} is over ${maxUploadBytes() / MB} MB, the most a chat file can be`);
        }
        const files = this.connection.getRepository(ctx, AssistantFile);
        const recent = await files.count({ where: { userId, origin: 'upload', createdAt: MoreThan(new Date(Date.now() - 60 * 60 * 1000)) } });
        if (recent >= UPLOADS_PER_HOUR) {
            throw new UserInputError(`You can attach ${UPLOADS_PER_HOUR} files an hour. Try again later`);
        }
        const used = Number(
            (await files.createQueryBuilder('file').select('COALESCE(SUM(file.size), 0)', 'used').where('file.channelId = :channelId', { channelId: ctx.channelId }).getRawOne<{ used: string }>())
                ?.used ?? 0,
        );
        if (used + input.size > storeQuotaBytes()) {
            throw new UserInputError(`This store's chat files would go over ${storeQuotaBytes() / 1024 / MB} GB. Older chat files are removed after 90 days`);
        }
        const storageKey = `assistant-files/${randomUUID()}`;
        const plan = await this.transfer().planUpload(storageKey, input.size, type.mimeType);
        const file = await files.save(
            new AssistantFile({
                conversation: chat,
                channelId: ctx.channelId,
                userId,
                name,
                mimeType: type.mimeType,
                size: input.size,
                storageKey,
                origin: 'upload',
                status: 'uploading',
                uploadId: plan.uploadId,
            }),
        );
        return { file: assistantFileView(file), uploadId: plan.uploadId, partSize: plan.partSize, parts: plan.parts };
    }

    async completeUpload(ctx: RequestContext, id: ID, parts: Array<{ number: number; etag: string }>): Promise<AssistantFile> {
        const file = await this.uploading(ctx, id);
        const transfer = this.transfer();
        try {
            await transfer.completeUpload(file.storageKey, file.uploadId, parts);
        } catch (error) {
            throw new UserInputError(`${file.name} didn't finish uploading: ${(error as Error).message}`);
        }
        const size = await transfer.size(file.storageKey);
        const type = typeOf(file);
        const head = size ? await this.head(file.storageKey) : Buffer.alloc(0);
        if (!size || size !== file.size || (type?.signature && !type.signature.test(head.toString('latin1')))) {
            await this.configService.assetOptions.assetStorageStrategy.deleteFile(file.storageKey).catch(() => undefined);
            await this.connection.getRepository(ctx, AssistantFile).remove(file);
            throw new UserInputError(size && size !== file.size ? `${file.name} arrived incomplete. Try again` : `${file.name} isn't a valid ${path.extname(file.name).slice(1).toUpperCase()} file`);
        }
        file.status = 'ready';
        file.uploadId = null;
        const saved = await this.connection.getRepository(ctx, AssistantFile).save(file);
        await this.eventBus.publish(new AssistantFileEvent(ctx, saved, 'created'));
        return saved;
    }

    async abortUpload(ctx: RequestContext, id: ID): Promise<boolean> {
        const file = await this.uploading(ctx, id);
        await this.transfer().abortUpload(file.storageKey, file.uploadId);
        await this.connection.getRepository(ctx, AssistantFile).remove(file);
        return true;
    }

    private async uploading(ctx: RequestContext, id: ID): Promise<AssistantFile> {
        const file = ctx.activeUserId
            ? await this.connection.getRepository(ctx, AssistantFile).findOne({ where: { id, userId: ctx.activeUserId, channelId: ctx.channelId, status: 'uploading' } })
            : null;
        if (!file) throw new UserInputError(`There is no upload ${String(id)} in progress`);
        return file;
    }

    /** The first bytes of a stored file, to check it's what its name says. */
    private async head(storageKey: string): Promise<Buffer> {
        const stream = await rawStream(this.configService.assetOptions.assetStorageStrategy, storageKey);
        for await (const chunk of stream) {
            stream.destroy();
            return Buffer.from(chunk as Uint8Array).subarray(0, 16);
        }
        return Buffer.alloc(0);
    }

    async keepImage(owner: { userId: ID; channelId: ID; conversation: string }, image: { data: string; mimeType: string }, name: string): Promise<string> {
        const data = Buffer.from(image.data, 'base64');
        const storage = this.configService.assetOptions.assetStorageStrategy;
        const storageKey = await storage.writeFileFromBuffer(`assistant-files/${randomUUID()}`, data);
        const saved = await this.connection.rawConnection
            .getRepository(AssistantFile)
            .save(
                new AssistantFile({
                    conversation: owner.conversation,
                    channelId: owner.channelId,
                    userId: owner.userId,
                    name,
                    mimeType: image.mimeType,
                    size: data.length,
                    storageKey,
                    origin: 'screenshot',
                }),
            );
        return assistantFileUrl(saved.id);
    }

    async ownerFor(ctx: RequestContext, conversation?: string | null): Promise<ChatOwner> {
        const userId = ctx.activeUserId;
        if (!userId) {
            throw new ForbiddenError();
        }
        if (ctx.channel.code === DEFAULT_CHANNEL_CODE) {
            throw new UserInputError('Choose a store first');
        }
        const assistant = await this.assistants.assistantOf(ctx.session);
        if (assistant === 'expired') {
            throw new ForbiddenError();
        }
        if (assistant) {
            return { userId, channelId: ctx.channelId, conversation: assistant.conversation };
        }
        const chat = conversation?.trim();
        if (!chat || chat.length > 200) {
            throw new UserInputError('Name the chat to keep the pictures in (1 to 200 characters)');
        }
        return { userId, channelId: ctx.channelId, conversation: chat };
    }

    async keepMade(owner: ChatOwner, pictures: Array<{ data: Buffer; mimeType: string; name: string }>, madeWith: PictureMade): Promise<AssistantFile[]> {
        const storage = this.configService.assetOptions.assetStorageStrategy;
        const keys: string[] = [];
        try {
            for (const picture of pictures) {
                keys.push(await storage.writeFileFromBuffer(`assistant-files/${randomUUID()}`, picture.data));
            }
            return await this.connection.rawConnection.transaction(manager =>
                manager.getRepository(AssistantFile).save(
                    pictures.map(
                        (picture, index) =>
                            new AssistantFile({
                                conversation: owner.conversation,
                                channelId: owner.channelId,
                                userId: owner.userId,
                                name: picture.name,
                                mimeType: picture.mimeType,
                                size: picture.data.length,
                                storageKey: keys[index],
                                origin: 'made',
                                madeWith,
                            }),
                    ),
                ),
            );
        } catch (error) {
            await Promise.all(keys.map(key => storage.deleteFile(key).catch(() => undefined)));
            throw error;
        }
    }

    /**
     * Removes chat files once their chat hasn't been used for 90 days (a chat is used each time its assistant gets a
     * session), and uploads left unfinished for a day. Stores stay within their quota without anyone tidying up.
     */
    async removeOld(): Promise<{ removed: number; abandoned: number }> {
        const files = this.connection.rawConnection.getRepository(AssistantFile);
        const keep = Number(process.env.ASSISTANT_FILES_KEEP_DAYS || 90);
        const old = await files
            .createQueryBuilder('file')
            .where('file.createdAt < :cutoff', { cutoff: new Date(Date.now() - keep * 24 * 3600 * 1000) })
            .andWhere(
                `NOT EXISTS (SELECT 1 FROM assistant_session s WHERE s.conversation = file.conversation AND s."createdAt" >= :cutoff)`,
            )
            .take(500)
            .getMany();
        const abandoned = await files.find({ where: { status: 'uploading', createdAt: LessThan(new Date(Date.now() - 24 * 3600 * 1000)) }, take: 500 });
        const storage = this.configService.assetOptions.assetStorageStrategy;
        for (const file of abandoned) await this.transfer().abortUpload(file.storageKey, file.uploadId).catch(() => undefined);
        for (const file of [...old, ...abandoned]) await storage.deleteFile(file.storageKey).catch(() => undefined);
        await files.remove([...old, ...abandoned]);
        return { removed: old.length, abandoned: abandoned.length };
    }

    /** Records a file the files sandbox wrote to output/ and uploaded to `storageKey`, as a file in the chat. */
    keepOutput(owner: ChatOwner, file: { name: string; size: number; storageKey: string }): Promise<AssistantFile> {
        return this.connection.rawConnection.getRepository(AssistantFile).save(
            new AssistantFile({
                conversation: owner.conversation,
                channelId: owner.channelId,
                userId: owner.userId,
                name: file.name.slice(0, 255),
                mimeType: mimeTypeFor(file.name),
                size: file.size,
                storageKey: file.storageKey,
                origin: 'output',
                status: 'ready',
            }),
        );
    }

    /** The chat's ready files: the assistant's own chat, or the chat a person names. */
    async listForChat(ctx: RequestContext, conversation?: string | null): Promise<AssistantFile[]> {
        return this.chatFiles(await this.ownerFor(ctx, conversation));
    }

    /** One chat file the caller may open (the assistant: only its own chat's). */
    find(ctx: RequestContext, id: ID): Promise<AssistantFile | undefined> {
        return this.accessible(ctx, id);
    }

    /**
     * A file the assistant made, uploaded with GraphQL (eos files add): kept in the chat, checked like an attached file,
     * within the same size, hourly and store limits. It reaches the store's media library only through saveAsAsset.
     */
    async addMade(ctx: RequestContext, upload: UploadedFile, input: { name?: string | null; conversation?: string | null }): Promise<AssistantFile> {
        const owner = await this.ownerFor(ctx, input.conversation);
        const name = path.basename(input.name?.trim() || upload.filename).replace(/[\u0000-\u001f/\\]/g, '').slice(0, 255);
        if (!name) throw new UserInputError('Give the file a name');
        const type = typeOf({ name });
        if (!type) {
            throw new UserInputError('Chat files are pictures (PNG, JPEG, GIF, WebP), PDFs, CSV, text, Markdown, Word and Excel files, and zip archives of them');
        }
        const data = await readUpTo(upload.createReadStream(), maxUploadBytes());
        if (!data) throw new UserInputError(`${name} is over ${maxUploadBytes() / MB} MB, the most a chat file can be`);
        if (!data.length) throw new UserInputError(`${name} is empty`);
        if (type.signature && !type.signature.test(data.subarray(0, 4096).toString('latin1'))) {
            throw new UserInputError(`${name} isn't a valid ${path.extname(name).slice(1).toUpperCase()} file`);
        }
        const files = this.connection.getRepository(ctx, AssistantFile);
        const recent = await files.count({ where: { userId: owner.userId, origin: 'output', createdAt: MoreThan(new Date(Date.now() - 60 * 60 * 1000)) } });
        if (recent >= OUTPUTS_PER_HOUR) throw new UserInputError(`At most ${OUTPUTS_PER_HOUR} files an hour can be added to chats. Try again later`);
        const used = Number(
            (await files.createQueryBuilder('file').select('COALESCE(SUM(file.size), 0)', 'used').where('file.channelId = :channelId', { channelId: owner.channelId }).getRawOne<{ used: string }>())
                ?.used ?? 0,
        );
        if (used + data.length > storeQuotaBytes()) {
            throw new UserInputError(`This store's chat files would go over ${storeQuotaBytes() / 1024 / MB} GB. Older chat files are removed after 90 days`);
        }
        const storage = this.configService.assetOptions.assetStorageStrategy;
        const storageKey = await storage.writeFileFromBuffer(`assistant-files/${randomUUID()}`, data);
        try {
            const saved = await files.save(
                new AssistantFile({ conversation: owner.conversation, channelId: owner.channelId, userId: owner.userId, name, mimeType: type.mimeType, size: data.length, storageKey, origin: 'output', status: 'ready' }),
            );
            await this.eventBus.publish(new AssistantFileEvent(ctx, saved, 'created'));
            return saved;
        } catch (error) {
            await storage.deleteFile(storageKey).catch(() => undefined);
            throw error;
        }
    }

    /** The chat's files, ready to use: what the files sandbox copies in. */
    chatFiles(owner: ChatOwner): Promise<AssistantFile[]> {
        return this.connection.rawConnection
            .getRepository(AssistantFile)
            .find({ where: { conversation: owner.conversation, channelId: owner.channelId, userId: owner.userId, status: 'ready' }, order: { id: 'ASC' } });
    }

    madeToday(channelId: ID): Promise<number> {
        return this.connection.rawConnection
            .getRepository(AssistantFile)
            .count({ where: { channelId, origin: 'made', createdAt: MoreThan(new Date(Date.now() - 24 * 60 * 60 * 1000)) } });
    }

    /**
     * A file for the browser or the assistant. Pictures can come resized (`max`); everything else is streamed, never held
     * in memory. `forAssistant` is what the model is given when the file is attached: the file (a picture at 1568 px at
     * most) when it can read it whole, otherwise the note pointing to the files sandbox.
     */
    async serve(
        ctx: RequestContext,
        id: ID,
        options: { max?: number; forAssistant?: boolean } = {},
    ): Promise<{ file: AssistantFile; body: Buffer | Readable; length: number; mimeType: string } | undefined> {
        const file = await this.accessible(ctx, id);
        if (!file) return undefined;
        if (options.forAssistant && !readsWhole(file)) {
            const note = Buffer.from(sandboxNote(file));
            return { file, body: note, length: note.length, mimeType: 'text/plain; charset=utf-8' };
        }
        const max = options.max ?? (options.forAssistant ? 1568 : undefined);
        if (max && /^image\/(png|jpeg|webp|gif)$/.test(file.mimeType)) {
            const found = await this.content(ctx, id, max);
            if (!found) return undefined;
            // The attachment told the model "image/jpeg", so its copy is always a JPEG (transparency on white).
            const data = options.forAssistant && found.mimeType !== 'image/jpeg' ? await sharp(found.data).flatten({ background: '#ffffff' }).jpeg({ quality: 85 }).toBuffer() : found.data;
            const mimeType = options.forAssistant ? 'image/jpeg' : found.mimeType;
            return { file, body: data, length: data.length, mimeType };
        }
        const body = await rawStream(this.configService.assetOptions.assetStorageStrategy, file.storageKey);
        return { file, body, length: file.size, mimeType: file.mimeType };
    }

    async content(ctx: RequestContext, id: ID, max?: number): Promise<{ file: AssistantFile; data: Buffer; mimeType: string } | undefined> {
        const file = await this.accessible(ctx, id);
        if (!file) return undefined;
        const data = await this.configService.assetOptions.assetStorageStrategy.readFileToBuffer(file.storageKey);
        if (!max || !/^image\/(png|jpeg|webp|gif)$/.test(file.mimeType)) {
            return { file, data, mimeType: file.mimeType };
        }
        const side = Math.min(Math.max(Math.round(max), 64), 2048);
        const image = sharp(data).rotate().resize(side, side, { fit: 'inside', withoutEnlargement: true });
        const transparent = (await sharp(data).metadata()).hasAlpha && !(await sharp(data).stats()).isOpaque;
        const copy = await (transparent ? image.webp({ quality: 85 }) : image.flatten({ background: '#ffffff' }).jpeg({ quality: 85 })).toBuffer();
        return { file, data: copy, mimeType: transparent ? 'image/webp' : 'image/jpeg' };
    }

    async saveAsAsset(ctx: RequestContext, id: ID, place: PicturePlace = {}): Promise<Asset> {
        if ([place.productId, place.variantId, place.collectionId].filter(target => target != null).length > 1) {
            throw new UserInputError('Give one of productId, variantId or collectionId');
        }
        const file = await this.accessible(ctx, id);
        if (!file) {
            throw new UserInputError(`No file ${String(id)} in this chat`);
        }
        const storage = this.configService.assetOptions.assetStorageStrategy;
        const stream = await rawStream(storage, file.storageKey);
        const asset = await this.assetService.create(ctx, {
            file: { filename: file.name, mimetype: file.mimeType, createReadStream: () => stream } satisfies StoredMediaUpload,
        });
        if (isGraphQlErrorResult(asset)) {
            throw new UserInputError(`${file.name} can't be added to the store: ${asset.message}`);
        }
        const target = await this.place(ctx, asset, place);
        if (file.madeWith) {
            await this.eventBus.publish(new AssistantPictureEvent(ctx, 'added', [file], file.madeWith, { assetId: asset.id, assetName: asset.name, target }));
        }
        return asset;
    }

    private async place(ctx: RequestContext, asset: Asset, place: PicturePlace): Promise<string | undefined> {
        const featured = place.featured ?? true;
        const order = (current: Asset[] | undefined) => {
            const ids = (current ?? []).map(item => item.id).filter(item => !idsAreEqual(item, asset.id));
            return featured ? [asset.id, ...ids] : [...ids, asset.id];
        };
        const as = featured ? ' as its main picture' : '';
        if (place.productId != null || place.variantId != null) {
            this.allow(ctx, Permission.UpdateProduct);
        }
        if (place.productId != null) {
            const product = await this.productService.findOne(ctx, place.productId);
            if (!product) throw new UserInputError(`No product ${String(place.productId)} in this store`);
            const assetIds = order(await this.assetService.getEntityAssets(ctx, product));
            await this.productService.update(ctx, { id: product.id, assetIds, ...(featured ? { featuredAssetId: asset.id } : {}) });
            return `${product.name}${as}`;
        }
        if (place.variantId != null) {
            const variant = await this.productVariantService.findOne(ctx, place.variantId);
            if (!variant) throw new UserInputError(`No variant ${String(place.variantId)} in this store`);
            const assetIds = order(await this.assetService.getEntityAssets(ctx, variant));
            await this.productVariantService.update(ctx, [{ id: variant.id, assetIds, ...(featured ? { featuredAssetId: asset.id } : {}) }]);
            return `${variant.name}${as}`;
        }
        if (place.collectionId != null) {
            this.allow(ctx, Permission.UpdateCollection);
            const collection = await this.collectionService.findOne(ctx, place.collectionId);
            if (!collection) throw new UserInputError(`No collection ${String(place.collectionId)} in this store`);
            const assetIds = order(await this.assetService.getEntityAssets(ctx, collection));
            await this.collectionService.update(ctx, { id: collection.id, assetIds, ...(featured ? { featuredAssetId: asset.id } : {}) });
            return `${collection.name}${as}`;
        }
        return undefined;
    }

    private allow(ctx: RequestContext, permission: Permission): void {
        if (!ctx.userHasPermissions([Permission.UpdateCatalog]) && !ctx.userHasPermissions([permission])) {
            throw new ForbiddenError();
        }
    }

    private async accessible(ctx: RequestContext, id: ID): Promise<AssistantFile | undefined> {
        const userId = ctx.activeUserId;
        if (!userId || !/^\d+$/.test(String(id))) return undefined;
        const file = await this.connection.getRepository(ctx, AssistantFile).findOne({ where: { id, userId, status: 'ready' } });
        if (!file) return undefined;
        const inStore = ctx.session?.user?.channelPermissions.some(
            channel => idsAreEqual(channel.id, file.channelId) || channel.permissions.includes(Permission.SuperAdmin),
        );
        if (!inStore) return undefined;
        const assistant = await this.assistants.assistantOf(ctx.session);
        if (assistant === 'expired' || (assistant && assistant.conversation !== file.conversation)) return undefined;
        return file;
    }
}
