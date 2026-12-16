import { Controller, ForbiddenException, Get, Injectable, NotFoundException, Param, Put, Req, Res } from '@nestjs/common';
import { Allow, ConfigService, Permission } from '@vendure/core';
import type { Request, Response } from 'express';
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, rm, stat } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { PassThrough, Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { rawStream, readGrant, UPLOAD_ROUTE } from '../services/file-transfer';

const PARTS_DIR = path.join(os.tmpdir(), 'endofszn-uploads');
const partPath = (key: string, part: number) => path.join(PARTS_DIR, `${key.replace(/[^a-zA-Z0-9-]/g, '_')}.${part}`);

/**
 * Local development's stand-in for S3: parts streamed to a temp folder, joined into the asset storage on completion.
 * On AWS the browser and the sandbox talk to S3 directly and this route isn't used.
 */
@Injectable()
export class LocalUploadParts {
    constructor(private config: ConfigService) {}

    private storage() {
        return this.config.assetOptions.assetStorageStrategy;
    }

    private storedPath(key: string): string | null {
        const root = (this.storage() as unknown as { uploadPath?: string }).uploadPath;
        return root ? path.join(root, key) : null;
    }

    async writePart(key: string, part: number, body: Readable): Promise<number> {
        await mkdir(PARTS_DIR, { recursive: true });
        await pipeline(body, createWriteStream(partPath(key, part)));
        return (await stat(partPath(key, part))).size;
    }

    async writeWhole(key: string, body: Readable): Promise<void> {
        await this.storage().writeFileFromStream(key, body);
    }

    async join(key: string, count: number): Promise<void> {
        const joined = new PassThrough();
        const feeding = (async () => {
            for (let part = 1; part <= count; part++) {
                await pipeline(createReadStream(partPath(key, part)), joined, { end: false });
            }
            joined.end();
        })();
        await Promise.all([this.storage().writeFileFromStream(key, joined), feeding]);
        await this.drop(key, count);
    }

    async drop(key: string, count = 10_000): Promise<void> {
        for (let part = 1; part <= count; part++) {
            const file = partPath(key, part);
            const exists = await stat(file).then(
                () => true,
                () => false,
            );
            if (!exists) break;
            await rm(file, { force: true });
        }
    }

    async size(key: string): Promise<number | null> {
        const file = this.storedPath(key);
        return file ? stat(file).then(info => info.size, () => null) : null;
    }

    read(key: string): Promise<Readable> {
        return rawStream(this.storage(), key);
    }
}

@Controller(UPLOAD_ROUTE)
export class AssistantUploadsController {
    constructor(private parts: LocalUploadParts) {}

    @Put(':token')
    @Allow(Permission.Public)
    async put(@Param('token') token: string, @Req() req: Request, @Res() res: Response) {
        const grant = readGrant(token);
        if (!grant || grant.action !== 'put') throw new ForbiddenException();
        if (grant.part) {
            const size = await this.parts.writePart(grant.key, grant.part, req);
            res.setHeader('ETag', `"local-${grant.part}-${size}"`);
        } else {
            await this.parts.writeWhole(grant.key, req);
        }
        res.status(200).end();
    }

    @Get(':token')
    @Allow(Permission.Public)
    async get(@Param('token') token: string, @Res() res: Response) {
        const grant = readGrant(token);
        if (!grant || grant.action !== 'get') throw new ForbiddenException();
        const stream = await this.parts.read(grant.key).catch(() => null);
        if (!stream) throw new NotFoundException();
        res.setHeader('Content-Type', 'application/octet-stream');
        await pipeline(stream, res);
    }
}
