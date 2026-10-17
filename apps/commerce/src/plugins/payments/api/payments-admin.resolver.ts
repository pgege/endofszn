import { Args, Mutation, Query, Resolver } from '@nestjs/graphql';
import { Allow, Ctx, Permission, RequestContext, Transaction } from '@vendure/core';
import { manageStorePermission } from '../../tenancy/tenant-permissions';
import { FeeTerms } from '../payments.events';
import { PlatformFees, PlatformFeeService, StorePlatformFeeInput } from '../services/platform-fee.service';
import { StoreBusinessType, StorePaymentsService, StorePaymentsView, StripeAccountSession } from '../services/store-payments.service';

@Resolver()
export class PaymentsAdminResolver {
    constructor(
        private payments: StorePaymentsService,
        private fees: PlatformFeeService,
    ) {}

    @Query()
    @Allow(manageStorePermission.Permission)
    storePayments(@Ctx() ctx: RequestContext, @Args() args: { refresh?: boolean | null }): Promise<StorePaymentsView> {
        return this.payments.view(ctx, { refresh: !!args.refresh });
    }

    @Mutation()
    @Transaction()
    @Allow(manageStorePermission.Permission)
    startStorePayments(@Ctx() ctx: RequestContext, @Args() args: { businessType: StoreBusinessType }): Promise<StorePaymentsView> {
        return this.payments.start(ctx, args.businessType);
    }

    @Mutation()
    @Allow(manageStorePermission.Permission)
    createStripeAccountSession(@Ctx() ctx: RequestContext): Promise<StripeAccountSession> {
        return this.payments.accountSession(ctx);
    }

    @Query()
    @Allow(Permission.SuperAdmin)
    platformFees(@Ctx() ctx: RequestContext): Promise<PlatformFees> {
        return this.fees.list(ctx);
    }

    @Mutation()
    @Transaction()
    @Allow(Permission.SuperAdmin)
    updatePlatformFeeDefault(@Ctx() ctx: RequestContext, @Args() args: { input: FeeTerms }): Promise<PlatformFees> {
        return this.fees.updateDefault(ctx, args.input);
    }

    @Mutation()
    @Transaction()
    @Allow(Permission.SuperAdmin)
    setStorePlatformFee(@Ctx() ctx: RequestContext, @Args() args: { input: StorePlatformFeeInput }): Promise<PlatformFees> {
        return this.fees.setStore(ctx, args.input);
    }
}
