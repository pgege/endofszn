import { Controller, Get, Header, NotFoundException, Param, StreamableFile } from '@nestjs/common';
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
    async content(@Ctx() ctx: RequestContext, @Param('id') id: string): Promise<StreamableFile> {
        const found = await this.files.content(ctx, id);
        if (!found) {
            throw new NotFoundException();
        }
        const { file, data } = found;
        return new StreamableFile(data, {
            type: file.mimeType,
            length: data.length,
            disposition: `${INLINE.test(file.mimeType) ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(file.name)}`,
        });
    }
}
