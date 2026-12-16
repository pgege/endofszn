import { Args, Mutation, Resolver } from '@nestjs/graphql';
import { Allow, Asset, Ctx, ID, Permission, RequestContext, Transaction } from '@vendure/core';
import { AssistantFileService, assistantFileView, PicturePlace } from '../services/assistant-file.service';

@Resolver()
export class AssistantFileResolver {
    constructor(private files: AssistantFileService) {}

    @Mutation()
    @Allow(Permission.ReadCatalog)
    startAssistantFileUpload(@Ctx() ctx: RequestContext, @Args() args: { conversation: string; name: string; size: number }) {
        return this.files.startUpload(ctx, args);
    }

    @Mutation()
    @Allow(Permission.ReadCatalog)
    async completeAssistantFileUpload(@Ctx() ctx: RequestContext, @Args() args: { id: ID; parts: Array<{ number: number; etag: string }> }) {
        return assistantFileView(await this.files.completeUpload(ctx, args.id, args.parts));
    }

    @Mutation()
    @Allow(Permission.ReadCatalog)
    abortAssistantFileUpload(@Ctx() ctx: RequestContext, @Args() args: { id: ID }) {
        return this.files.abortUpload(ctx, args.id);
    }

    @Mutation()
    @Transaction()
    @Allow(Permission.CreateCatalog, Permission.CreateAsset)
    saveAssistantFileAsAsset(@Ctx() ctx: RequestContext, @Args() { id, ...place }: { id: ID } & PicturePlace): Promise<Asset> {
        return this.files.saveAsAsset(ctx, id, place);
    }
}
