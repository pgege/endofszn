import { Args, Mutation, Query, Resolver } from '@nestjs/graphql';
import { Allow, Asset, Ctx, ID, Permission, RequestContext, Transaction } from '@vendure/core';
import { AssistantFileService, assistantFileView, PicturePlace, type UploadedFile } from '../services/assistant-file.service';

@Resolver()
export class AssistantFileResolver {
    constructor(private files: AssistantFileService) {}

    @Query()
    @Allow(Permission.ReadCatalog)
    async assistantFiles(@Ctx() ctx: RequestContext, @Args() args: { conversation?: string | null }) {
        return (await this.files.listForChat(ctx, args.conversation)).map(assistantFileView);
    }

    @Query()
    @Allow(Permission.ReadCatalog)
    async assistantFile(@Ctx() ctx: RequestContext, @Args() args: { id: ID }) {
        const file = await this.files.find(ctx, args.id);
        return file ? assistantFileView(file) : null;
    }

    @Mutation()
    @Allow(Permission.ReadCatalog)
    async addAssistantFile(@Ctx() ctx: RequestContext, @Args() args: { file: Promise<UploadedFile>; name?: string | null; conversation?: string | null }) {
        return assistantFileView(await this.files.addMade(ctx, await args.file, args));
    }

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
