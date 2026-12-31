import { Args, Mutation, Query, Resolver } from '@nestjs/graphql';
import { Allow, Ctx, Permission, RequestContext } from '@vendure/core';
import { manageStorePermission } from '../../tenancy/tenant-permissions';
import { CreatedStore, CreateStoreInput, StoreProvisioningService } from '../services/store-provisioning.service';
import { StoreProfile, StoreProfileService, UpdateStoreProfileInput } from '../services/store-profile.service';

@Resolver()
export class StoresAdminResolver {
    constructor(
        private provisioning: StoreProvisioningService,
        private profiles: StoreProfileService,
    ) {}

    @Mutation()
    @Allow(Permission.Authenticated)
    createStore(@Ctx() ctx: RequestContext, @Args() args: { input: CreateStoreInput }): Promise<CreatedStore> {
        return this.provisioning.createStore(ctx, args.input);
    }

    @Query()
    @Allow(manageStorePermission.Permission)
    storeProfile(@Ctx() ctx: RequestContext): Promise<StoreProfile> {
        return this.profiles.profile(ctx);
    }

    @Query()
    @Allow(Permission.Authenticated)
    storefrontAddress(@Ctx() ctx: RequestContext): Promise<string> {
        return this.profiles.address(ctx);
    }

    @Mutation()
    @Allow(manageStorePermission.Permission)
    updateStoreProfile(@Ctx() ctx: RequestContext, @Args() args: { input: UpdateStoreProfileInput }): Promise<StoreProfile> {
        return this.profiles.update(ctx, args.input);
    }
}
