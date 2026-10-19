import { Args, Mutation, Resolver } from '@nestjs/graphql';
import { Allow, Asset, Ctx, ID, Permission, RequestContext, StoredMediaUpload, Transaction } from '@vendure/core';
import { AssistantFileService, assistantFileView, PicturePlace } from '../services/assistant-file.service';

@Resolver()
export class AssistantFileResolver {
    constructor(private files: AssistantFileService) {}

    @Mutation()
    @Allow(Permission.ReadCatalog)
    async uploadAssistantFile(@Ctx() ctx: RequestContext, @Args() args: { conversation: string; file: Promise<StoredMediaUpload> }) {
        return assistantFileView(await this.files.upload(ctx, args.conversation, args.file));
    }

    @Mutation()
    @Transaction()
    @Allow(Permission.CreateCatalog, Permission.CreateAsset)
    saveAssistantFileAsAsset(@Ctx() ctx: RequestContext, @Args() { id, ...place }: { id: ID } & PicturePlace): Promise<Asset> {
        return this.files.saveAsAsset(ctx, id, place);
    }
}
