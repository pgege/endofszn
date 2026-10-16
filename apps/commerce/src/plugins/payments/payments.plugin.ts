import { OnApplicationBootstrap } from '@nestjs/common';
import { PluginCommonModule, ProcessContext, ScheduledTask, TransactionalConnection, VendurePlugin } from '@vendure/core';
import { LessThan } from 'typeorm';
import { TenancyPlugin } from '../tenancy/tenancy.plugin';
import { paymentsAdminApiExtensions, paymentsShopApiExtensions } from './api/api-extensions';
import { PaymentsAdminResolver } from './api/payments-admin.resolver';
import { PaymentsShopResolver } from './api/payments-shop.resolver';
import { StripeWebhookController } from './api/stripe-webhook.controller';
import { PlatformFee } from './entities/platform-fee.entity';
import { StorePaymentAccount } from './entities/store-payment-account.entity';
import { StripeEvent } from './entities/stripe-event.entity';
import { STRIPE_WEBHOOK_ROUTE } from './payment-codes';
import { rawBody } from './raw-body';
import { PlatformFeeService } from './services/platform-fee.service';
import { StorePaymentsService } from './services/store-payments.service';
import { StripeCheckoutService } from './services/stripe-checkout.service';
import { StripeWebhookService } from './services/stripe-webhook.service';
import { StripeService } from './services/stripe.service';
import { stripeAccountReadyChecker, stripeCardHandler } from './stripe-card';

const STRIPE_EVENT_RETENTION_DAYS = 30;

const removeOldStripeEvents = new ScheduledTask({
    id: 'endofszn-remove-old-stripe-events',
    description: `Removes the record of processed Stripe events after ${STRIPE_EVENT_RETENTION_DAYS} days`,
    schedule: cron => cron.everyDayAt(4, 0),
    async execute({ injector }) {
        const result = await injector
            .get(TransactionalConnection)
            .rawConnection.getRepository(StripeEvent)
            .delete({ createdAt: LessThan(new Date(Date.now() - STRIPE_EVENT_RETENTION_DAYS * 86_400_000)) });
        return { removed: result.affected ?? 0 };
    },
});

@VendurePlugin({
    imports: [PluginCommonModule, TenancyPlugin],
    entities: [StorePaymentAccount, PlatformFee, StripeEvent],
    providers: [StripeService, PlatformFeeService, StorePaymentsService, StripeCheckoutService, StripeWebhookService],
    exports: [StorePaymentsService, PlatformFeeService, StripeCheckoutService],
    controllers: [StripeWebhookController],
    adminApiExtensions: { schema: paymentsAdminApiExtensions, resolvers: [PaymentsAdminResolver] },
    shopApiExtensions: { schema: paymentsShopApiExtensions, resolvers: [PaymentsShopResolver] },
    configuration: config => {
        config.paymentOptions.paymentMethodHandlers.push(stripeCardHandler);
        (config.paymentOptions.paymentMethodEligibilityCheckers ??= []).push(stripeAccountReadyChecker);
        (config.customFields.Order ??= []).push({ name: 'stripePaymentIntentId', type: 'string', internal: true, nullable: true });
        config.schedulerOptions.tasks.push(removeOldStripeEvents);
        config.apiOptions.middleware.push({ route: STRIPE_WEBHOOK_ROUTE, handler: rawBody, beforeListen: true });
        return config;
    },
    dashboard: './dashboard/index.tsx',
    compatibility: '^3.8.0',
})
export class PaymentsPlugin implements OnApplicationBootstrap {
    constructor(
        private processContext: ProcessContext,
        private payments: StorePaymentsService,
    ) {}

    async onApplicationBootstrap() {
        if (this.processContext.isServer) {
            await this.payments.alignPaymentMethods();
        }
    }
}
