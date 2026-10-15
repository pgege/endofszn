import { Args, Mutation, Resolver } from '@nestjs/graphql';
import { Allow, Asset, Ctx, ID, Permission, RequestContext, StoredMediaUpload, Transaction } from '@vendure/core';
import { AssistantFileService, assistantFileUrl } from '../services/assistant-file.service';

@Resolver()
export class AssistantFileResolver {
    constructor(private files: AssistantFileService) {}

    @Mutation()
    @Allow(Permission.ReadCatalog)
    async uploadAssistantFile(@Ctx() ctx: RequestContext, @Args() args: { conversation: string; file: Promise<StoredMediaUpload> }) {
        const file = await this.files.upload(ctx, args.conversation, args.file);
        return { id: file.id, name: file.name, mimeType: file.mimeType, size: file.size, url: assistantFileUrl(file.id) };
    }

    @Mutation()
    @Transaction()
    @Allow(Permission.CreateCatalog, Permission.CreateAsset)
    saveAssistantFileAsAsset(@Ctx() ctx: RequestContext, @Args() args: { id: ID }): Promise<Asset> {
        return this.files.saveAsAsset(ctx, args.id);
    }
}
