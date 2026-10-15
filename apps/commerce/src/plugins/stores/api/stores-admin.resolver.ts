import { Args, Mutation, Resolver } from '@nestjs/graphql';
import { Allow, Ctx, Permission, RequestContext } from '@vendure/core';
import { CreatedStore, CreateStoreInput, StoreProvisioningService } from '../services/store-provisioning.service';

@Resolver()
export class StoresAdminResolver {
    constructor(private provisioning: StoreProvisioningService) {}

    @Mutation()
    @Allow(Permission.Authenticated)
    createStore(@Ctx() ctx: RequestContext, @Args() args: { input: CreateStoreInput }): Promise<CreatedStore> {
        return this.provisioning.createStore(ctx, args.input);
    }
}
