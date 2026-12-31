import { Args, Mutation, Query, Resolver } from '@nestjs/graphql';
import { Allow, Ctx, ID, Permission, Refund, RequestContext, Transaction } from '@vendure/core';
import { manageStorePermission } from '../../tenancy/tenant-permissions';
import { FeeTerms } from '../payments.events';
import { CardPaymentProblems, CardPaymentService } from '../services/card-payments.service';
import { PlatformFees, PlatformFeeService, StorePlatformFeeInput } from '../services/platform-fee.service';
import { StoreBusinessType, StorePaymentsService, StorePaymentsView, StripeAccountSession } from '../services/store-payments.service';

@Resolver()
export class PaymentsAdminResolver {
    constructor(
        private payments: StorePaymentsService,
        private fees: PlatformFeeService,
        private cardPayments: CardPaymentService,
    ) {}

    @Query()
    @Allow(Permission.ReadOrder)
    cardPaymentProblems(@Ctx() ctx: RequestContext, @Args() args: { orderId: ID }): Promise<CardPaymentProblems> {
        return this.cardPayments.problems(ctx, args.orderId);
    }

    @Mutation()
    @Allow(Permission.UpdateOrder)
    sendRefundAgain(@Ctx() ctx: RequestContext, @Args() args: { refundId: ID }): Promise<Refund> {
        return this.cardPayments.sendRefundAgain(ctx, args.refundId);
    }

    @Mutation()
    @Allow(Permission.UpdateOrder)
    refundChargedCardPayment(@Ctx() ctx: RequestContext, @Args() args: { orderId: ID; paymentIntentId: string }): Promise<CardPaymentProblems> {
        return this.cardPayments.refundUnplaced(ctx, args.orderId, args.paymentIntentId);
    }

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
