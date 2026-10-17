import { Args, Mutation, Query, Resolver } from '@nestjs/graphql';
import { Allow, Ctx, RequestContext, Transaction } from '@vendure/core';
import { manageStorePermission } from '../../tenancy/tenant-permissions';
import { CartSettingsView, StoreCartSettingsService, UpdateCartSettingsInput } from '../services/store-cart-settings.service';
import { CheckoutSettingsView, StoreCheckoutSettingsService, storeChannelOf, UpdateCheckoutSettingsInput } from '../services/store-checkout-settings.service';

@Resolver()
export class CheckoutAdminResolver {
    constructor(
        private settings: StoreCheckoutSettingsService,
        private cartSettings: StoreCartSettingsService,
    ) {}

    @Query()
    @Allow(manageStorePermission.Permission)
    storeCheckoutSettings(@Ctx() ctx: RequestContext): Promise<CheckoutSettingsView> {
        return this.settings.forStore(ctx, storeChannelOf(ctx).id);
    }

    @Mutation()
    @Transaction()
    @Allow(manageStorePermission.Permission)
    updateStoreCheckoutSettings(@Ctx() ctx: RequestContext, @Args() args: { input: UpdateCheckoutSettingsInput }): Promise<CheckoutSettingsView> {
        return this.settings.update(ctx, args.input);
    }

    @Query()
    @Allow(manageStorePermission.Permission)
    storeCartSettings(@Ctx() ctx: RequestContext): Promise<CartSettingsView> {
        return this.cartSettings.forStore(ctx, storeChannelOf(ctx).id);
    }

    @Mutation()
    @Transaction()
    @Allow(manageStorePermission.Permission)
    updateStoreCartSettings(@Ctx() ctx: RequestContext, @Args() args: { input: UpdateCartSettingsInput }): Promise<CartSettingsView> {
        return this.cartSettings.update(ctx, args.input);
    }
}
