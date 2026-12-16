import {
    AbortMultipartUploadCommand,
    CompleteMultipartUploadCommand,
    CreateMultipartUploadCommand,
    GetObjectCommand,
    HeadObjectCommand,
    PutObjectCommand,
    S3Client,
    UploadPartCommand,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import type { AssetStorageStrategy } from '@vendure/core';
import { createHmac, timingSafeEqual } from 'node:crypto';
import type { Readable } from 'node:stream';

/**
 * How chat files move without passing through commerce's memory: the browser uploads straight to storage, and the
 * files sandbox copies files in and out with short-lived signed URLs. On AWS that's S3 (presigned URLs, multipart
 * above PART_SIZE, 8 MB); locally, commerce's own signed upload route writing to disk (UPLOAD_ROUTE).
 */

export const UPLOAD_ROUTE = 'api/commerce/assistant-uploads';

/**
 * A stored file's bytes as a stream. Vendure's local storage reads as 'binary' (Latin-1) strings unless asked for no
 * encoding, which re-encodes any byte over 127 when piped; S3 ignores the argument.
 */
export function rawStream(storage: AssetStorageStrategy, key: string): Promise<Readable> {
    return (storage.readFileToStream as (identifier: string, encoding?: null) => Promise<Readable>).call(storage, key, null);
}
// 8 MB parts, sent 4 at a time by the browser: on a slow or flaky connection a failed part is retried on its own, and
// parallel parts use a high-latency link better than one long request. S3 allows 10,000 parts (80 GB at this size).
export const PART_SIZE = 8 * 1024 * 1024;
const SINGLE_PUT_MAX = PART_SIZE;
const URL_SECONDS = 60 * 60;

export interface UploadPlan {
    uploadId: string | null;
    partSize: number;
    parts: Array<{ number: number; url: string }>;
}

export interface FileTransfer {
    readonly kind: 's3' | 'local';
    planUpload(key: string, size: number, mimeType: string): Promise<UploadPlan>;
    completeUpload(key: string, uploadId: string | null, parts: Array<{ number: number; etag: string }>): Promise<void>;
    abortUpload(key: string, uploadId: string | null): Promise<void>;
    /** The stored object's size, or null if it isn't there. */
    size(key: string): Promise<number | null>;
    /** A URL a sandbox can GET the file from, and one it can PUT a new file to. */
    getUrl(key: string): Promise<string>;
    putUrl(key: string, mimeType: string): Promise<string>;
}

export class S3FileTransfer implements FileTransfer {
    readonly kind = 's3';
    private readonly client = new S3Client({ region: process.env.AWS_REGION ?? 'us-east-1' });

    constructor(private readonly bucket: string) {}

    // The content type isn't signed: browsers guess it differently (a .csv can arrive as text/csv or Excel's type), and
    // commerce serves every file with the type it recorded.
    async planUpload(key: string, size: number): Promise<UploadPlan> {
        if (size <= SINGLE_PUT_MAX) {
            const url = await getSignedUrl(this.client, new PutObjectCommand({ Bucket: this.bucket, Key: key }), { expiresIn: URL_SECONDS });
            return { uploadId: null, partSize: size, parts: [{ number: 1, url }] };
        }
        const created = await this.client.send(new CreateMultipartUploadCommand({ Bucket: this.bucket, Key: key }));
        const uploadId = created.UploadId!;
        const count = Math.ceil(size / PART_SIZE);
        const parts = await Promise.all(
            Array.from({ length: count }, async (_, index) => ({
                number: index + 1,
                url: await getSignedUrl(this.client, new UploadPartCommand({ Bucket: this.bucket, Key: key, UploadId: uploadId, PartNumber: index + 1 }), {
                    expiresIn: URL_SECONDS,
                }),
            })),
        );
        return { uploadId, partSize: PART_SIZE, parts };
    }

    async completeUpload(key: string, uploadId: string | null, parts: Array<{ number: number; etag: string }>): Promise<void> {
        if (!uploadId) return;
        await this.client.send(
            new CompleteMultipartUploadCommand({
                Bucket: this.bucket,
                Key: key,
                UploadId: uploadId,
                MultipartUpload: { Parts: [...parts].sort((a, b) => a.number - b.number).map(part => ({ PartNumber: part.number, ETag: part.etag })) },
            }),
        );
    }

    async abortUpload(key: string, uploadId: string | null): Promise<void> {
        if (uploadId) await this.client.send(new AbortMultipartUploadCommand({ Bucket: this.bucket, Key: key, UploadId: uploadId })).catch(() => undefined);
    }

    async size(key: string): Promise<number | null> {
        try {
            return (await this.client.send(new HeadObjectCommand({ Bucket: this.bucket, Key: key }))).ContentLength ?? null;
        } catch {
            return null;
        }
    }

    getUrl(key: string): Promise<string> {
        return getSignedUrl(this.client, new GetObjectCommand({ Bucket: this.bucket, Key: key }), { expiresIn: URL_SECONDS });
    }

    putUrl(key: string): Promise<string> {
        return getSignedUrl(this.client, new PutObjectCommand({ Bucket: this.bucket, Key: key }), { expiresIn: URL_SECONDS });
    }
}

/** Signed tokens for the local upload route: which key and part, what it allows, and until when. */
export interface TransferGrant {
    key: string;
    action: 'put' | 'get';
    part?: number;
    exp: number;
}

function secret(): string {
    return process.env.COMMERCE_INTERNAL_KEY || process.env.VENDURE_COOKIE_SECRET || 'endofszn-local-transfer';
}

export function signGrant(grant: TransferGrant): string {
    const body = Buffer.from(JSON.stringify(grant)).toString('base64url');
    const mac = createHmac('sha256', secret()).update(body).digest('base64url');
    return `${body}.${mac}`;
}

export function readGrant(token: string): TransferGrant | null {
    const [body, mac] = token.split('.');
    if (!body || !mac) return null;
    const expected = createHmac('sha256', secret()).update(body).digest('base64url');
    if (mac.length !== expected.length || !timingSafeEqual(Buffer.from(mac), Buffer.from(expected))) return null;
    const grant = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as TransferGrant;
    return grant.exp > Date.now() / 1000 && grant.key.startsWith('assistant-files/') && !grant.key.includes('..') ? grant : null;
}

/**
 * Local development: URLs to commerce's upload route, which streams each part to disk and joins them on completion
 * (see AssistantUploadsController). `base` is how the caller reaches commerce: relative for the browser, an absolute
 * address for a sandbox container.
 */
export class LocalFileTransfer implements FileTransfer {
    readonly kind = 'local';

    constructor(
        private readonly parts: { size(key: string): Promise<number | null>; join(key: string, count: number): Promise<void>; drop(key: string): Promise<void> },
        private readonly sandboxBase: string,
    ) {}

    private url(base: string, grant: Omit<TransferGrant, 'exp'>): string {
        return `${base}/${UPLOAD_ROUTE}/${signGrant({ ...grant, exp: Math.floor(Date.now() / 1000) + URL_SECONDS })}`;
    }

    async planUpload(key: string, size: number): Promise<UploadPlan> {
        const count = Math.max(1, Math.ceil(size / PART_SIZE));
        return {
            uploadId: String(count),
            partSize: PART_SIZE,
            parts: Array.from({ length: count }, (_, index) => ({ number: index + 1, url: this.url('', { key, action: 'put', part: index + 1 }) })),
        };
    }

    completeUpload(key: string, uploadId: string | null): Promise<void> {
        return this.parts.join(key, Number(uploadId) || 1);
    }

    abortUpload(key: string): Promise<void> {
        return this.parts.drop(key);
    }

    size(key: string): Promise<number | null> {
        return this.parts.size(key);
    }

    async getUrl(key: string): Promise<string> {
        return this.url(this.sandboxBase, { key, action: 'get' });
    }

    async putUrl(key: string): Promise<string> {
        return this.url(this.sandboxBase, { key, action: 'put' });
    }
}
