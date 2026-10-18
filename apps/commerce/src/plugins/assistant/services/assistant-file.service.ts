import { Injectable } from '@nestjs/common';
import { DEFAULT_CHANNEL_CODE } from '@vendure/common/lib/shared-constants';
import {
    Asset,
    AssetService,
    ConfigService,
    EventBus,
    ForbiddenError,
    ID,
    idsAreEqual,
    isGraphQlErrorResult,
    Permission,
    RequestContext,
    StoredMediaUpload,
    TransactionalConnection,
    UserInputError,
} from '@vendure/core';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { Readable } from 'node:stream';
import { MoreThan } from 'typeorm';
import { AssistantFileEvent } from '../assistant.events';
import { AssistantFile } from '../entities/assistant-file.entity';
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
        const recent = await files.count({ where: { userId, createdAt: MoreThan(new Date(Date.now() - 60 * 60 * 1000)) } });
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
                new AssistantFile({ conversation: chat, channelId: ctx.channelId, userId, name, mimeType: type.mimeType, size: data.length, storageKey }),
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
            .save(new AssistantFile({ conversation: owner.conversation, channelId: owner.channelId, userId: owner.userId, name, mimeType: image.mimeType, size: data.length, storageKey }));
        return assistantFileUrl(saved.id);
    }

    async content(ctx: RequestContext, id: ID): Promise<{ file: AssistantFile; data: Buffer } | undefined> {
        const file = await this.accessible(ctx, id);
        if (!file) return undefined;
        return { file, data: await this.configService.assetOptions.assetStorageStrategy.readFileToBuffer(file.storageKey) };
    }

    async saveAsAsset(ctx: RequestContext, id: ID): Promise<Asset> {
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
        return asset;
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
