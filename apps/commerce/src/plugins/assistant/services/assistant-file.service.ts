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
import { MoreThan } from 'typeorm';
import { AssistantFileEvent, AssistantPictureEvent } from '../assistant.events';
import { AssistantFile, PictureMade } from '../entities/assistant-file.entity';
import { AssistantSessionService } from './assistant-session.service';

export const ASSISTANT_FILES_ROUTE = 'api/commerce/assistant-files';

const ASSISTANT_STRATEGY = 'endofszn-assistant';
const IMAGE_BYTES = 3_750_000;
const DOCUMENT_BYTES = 4_500_000;
const UPLOADS_PER_HOUR = 30;

interface FileType {
    mimeType: string;
    maxBytes: number;
    signature?: RegExp;
}

const image = (mimeType: string, signature: RegExp): FileType => ({ mimeType, maxBytes: IMAGE_BYTES, signature });
const document = (mimeType: string, signature?: RegExp): FileType => ({ mimeType, maxBytes: DOCUMENT_BYTES, signature });

const FILE_TYPES: Record<string, FileType> = {
    png: image('image/png', /^\x89PNG\r\n\x1a\n/),
    jpg: image('image/jpeg', /^\xff\xd8\xff/),
    jpeg: image('image/jpeg', /^\xff\xd8\xff/),
    gif: image('image/gif', /^GIF8[79]a/),
    webp: image('image/webp', /^RIFF[\s\S]{4}WEBP/),
    pdf: document('application/pdf', /^%PDF-/),
    csv: document('text/csv'),
    txt: document('text/plain'),
    md: document('text/markdown'),
    doc: document('application/msword', /^\xd0\xcf\x11\xe0/),
    docx: document('application/vnd.openxmlformats-officedocument.wordprocessingml.document', /^PK\x03\x04/),
    xls: document('application/vnd.ms-excel', /^\xd0\xcf\x11\xe0/),
    xlsx: document('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', /^PK\x03\x04/),
};

export const ASSISTANT_FILE_EXTENSIONS = Object.keys(FILE_TYPES);

export function assistantFileUrl(id: ID): string {
    return `/${ASSISTANT_FILES_ROUTE}/${String(id)}`;
}

export function assistantFileView(file: AssistantFile) {
    return { id: file.id, name: file.name, mimeType: file.mimeType, size: file.size, url: assistantFileUrl(file.id) };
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

async function readUpload(upload: StoredMediaUpload, maxBytes: number): Promise<Buffer> {
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of upload.createReadStream()) {
        const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array);
        size += bytes.length;
        if (size > maxBytes) {
            const limit = maxBytes === IMAGE_BYTES ? '3.75 MB' : '4.5 MB';
            throw new UserInputError(`${upload.filename} is over ${limit}, the most the assistant can read`);
        }
        chunks.push(bytes);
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
    ) {}

    async upload(ctx: RequestContext, conversation: string, upload: Promise<StoredMediaUpload> | StoredMediaUpload): Promise<AssistantFile> {
        const userId = ctx.activeUserId;
        if (!userId || ctx.session?.authenticationStrategy === ASSISTANT_STRATEGY) {
            throw new ForbiddenError();
        }
        if (ctx.channel.code === DEFAULT_CHANNEL_CODE) {
            throw new UserInputError('Choose a store before attaching files');
        }
        const chat = conversation.trim();
        if (!chat || chat.length > 200) {
            throw new UserInputError('A conversation ID is 1 to 200 characters');
        }
        const file = await upload;
        const name = path.basename(file.filename).slice(0, 255);
        const type = FILE_TYPES[path.extname(name).slice(1).toLowerCase()];
        if (!type) {
            throw new UserInputError('The assistant reads pictures (PNG, JPEG, GIF, WebP), PDFs, CSV, text, Markdown, Word and Excel files');
        }
        const files = this.connection.getRepository(ctx, AssistantFile);
        const recent = await files.count({ where: { userId, origin: 'upload', createdAt: MoreThan(new Date(Date.now() - 60 * 60 * 1000)) } });
        if (recent >= UPLOADS_PER_HOUR) {
            throw new UserInputError(`You can attach ${UPLOADS_PER_HOUR} files an hour. Try again later`);
        }
        const data = await readUpload(file, type.maxBytes);
        if (!data.length || (type.signature && !type.signature.test(data.subarray(0, 16).toString('latin1')))) {
            throw new UserInputError(`${name} isn't a valid ${path.extname(name).slice(1).toUpperCase()} file`);
        }
        const storage = this.configService.assetOptions.assetStorageStrategy;
        const storageKey = await storage.writeFileFromBuffer(`assistant-files/${randomUUID()}`, data);
        try {
            const saved = await files.save(
                new AssistantFile({ conversation: chat, channelId: ctx.channelId, userId, name, mimeType: type.mimeType, size: data.length, storageKey, origin: 'upload' }),
            );
            await this.eventBus.publish(new AssistantFileEvent(ctx, saved, 'created'));
            return saved;
        } catch (error) {
            await storage.deleteFile(storageKey).catch(() => undefined);
            throw error;
        }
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

    madeToday(channelId: ID): Promise<number> {
        return this.connection.rawConnection
            .getRepository(AssistantFile)
            .count({ where: { channelId, origin: 'made', createdAt: MoreThan(new Date(Date.now() - 24 * 60 * 60 * 1000)) } });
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
        const found = await this.content(ctx, id);
        if (!found) {
            throw new UserInputError(`No file ${String(id)} in this chat`);
        }
        const { file, data } = found;
        const asset = await this.assetService.create(ctx, {
            file: { filename: file.name, mimetype: file.mimeType, createReadStream: () => Readable.from([data]) } satisfies StoredMediaUpload,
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
        const file = await this.connection.getRepository(ctx, AssistantFile).findOne({ where: { id, userId } });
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
