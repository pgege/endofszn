import { Controller, Get, Header, NotFoundException, Param, Query, StreamableFile } from '@nestjs/common';
import { Allow, Ctx, Permission, RequestContext } from '@vendure/core';
import { ASSISTANT_FILES_ROUTE, AssistantFileService } from '../services/assistant-file.service';

const INLINE = /^(image\/|application\/pdf$)/;

@Controller(ASSISTANT_FILES_ROUTE)
export class AssistantFilesController {
    constructor(private files: AssistantFileService) {}

    @Get(':id')
    @Allow(Permission.Authenticated)
    @Header('Cache-Control', 'private, max-age=3600')
    @Header('X-Content-Type-Options', 'nosniff')
    async content(@Ctx() ctx: RequestContext, @Param('id') id: string, @Query('max') max?: string, @Query('for') purpose?: string): Promise<StreamableFile> {
        const found = await this.files.serve(ctx, id, { max: Number(max) || undefined, forAssistant: purpose === 'assistant' });
        if (!found) {
            throw new NotFoundException();
        }
        const { file, body, length, mimeType } = found;
        const options = {
            type: mimeType,
            length,
            disposition: `${INLINE.test(mimeType) || mimeType.startsWith('text/plain') ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(file.name)}`,
        };
        return Buffer.isBuffer(body) ? new StreamableFile(body, options) : new StreamableFile(body, options);
    }
}
