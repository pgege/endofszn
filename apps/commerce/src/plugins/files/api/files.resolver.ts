import { Args, Mutation, Resolver } from '@nestjs/graphql';
import { Allow, Ctx, Permission, RequestContext } from '@vendure/core';
import { FilesSandboxService } from '../services/files-sandbox.service';

@Resolver()
export class FilesResolver {
    constructor(private sandbox: FilesSandboxService) {}

    @Mutation()
    @Allow(Permission.ReadCatalog)
    runFilesCommand(@Ctx() ctx: RequestContext, @Args() args: { command: string; conversation?: string | null }) {
        return this.sandbox.run(ctx, args.command, args.conversation);
    }
}
