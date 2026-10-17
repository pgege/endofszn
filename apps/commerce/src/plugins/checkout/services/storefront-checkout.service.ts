import { Injectable } from '@nestjs/common';
import { Channel, dummyPaymentHandler, PaymentMethodService, RequestContext, TransactionalConnection } from '@vendure/core';
import { CheckoutPaymentView, StorePaymentsService } from '../../payments/services/store-payments.service';
import { StripeCheckoutService } from '../../payments/services/stripe-checkout.service';
import { CheckoutSettingsView, StoreCheckoutSettingsService } from './store-checkout-settings.service';

const IS_DEV = process.env.APP_ENV !== 'prod';

export interface StorefrontCheckoutView {
    settings: CheckoutSettingsView;
    country: string | null;
    payment: CheckoutPaymentView & { cardMethodCode: string | null; testMethod: { code: string; name: string } | null };
}

@Injectable()
export class StorefrontCheckoutService {
    constructor(
        private connection: TransactionalConnection,
        private settings: StoreCheckoutSettingsService,
        private payments: StorePaymentsService,
        private checkout: StripeCheckoutService,
        private paymentMethods: PaymentMethodService,
    ) {}

    async view(ctx: RequestContext): Promise<StorefrontCheckoutView> {
        const [settings, payment, country] = await Promise.all([this.settings.forStore(ctx), this.payments.checkoutPayment(ctx), this.sellingCountry(ctx)]);
        return {
            settings,
            country,
            payment: {
                ...payment,
                cardMethodCode: payment.canTakeCards ? await this.checkout.cardMethodCode(ctx) : null,
                testMethod: payment.canTakeCards ? null : await this.testMethod(ctx),
            },
        };
    }

    private async sellingCountry(ctx: RequestContext): Promise<string | null> {
        const channel = await this.connection
            .getRepository(ctx, Channel)
            .findOne({ where: { id: ctx.channelId }, relations: { defaultShippingZone: { members: { parent: true } } } });
        const members = channel?.defaultShippingZone?.members ?? [];
        const region = members.length === 1 ? members[0] : undefined;
        return (region?.type === 'country' ? region.code : region?.parent?.code) ?? null;
    }

    private async testMethod(ctx: RequestContext): Promise<{ code: string; name: string } | null> {
        if (!IS_DEV) {
            return null;
        }
        const methods = await this.paymentMethods.findAll(ctx, { filter: { enabled: { eq: true } } });
        const test = methods.items.find(method => method.handler.code === dummyPaymentHandler.code);
        return test ? { code: test.code, name: test.name } : null;
    }
}
