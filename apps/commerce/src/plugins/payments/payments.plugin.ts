import { OnApplicationBootstrap } from '@nestjs/common';
import { APP_INTERCEPTOR } from '@nestjs/core';
import { EventBus, Logger, PluginCommonModule, ProcessContext, ScheduledTask, TransactionalConnection, VendurePlugin } from '@vendure/core';
import { filter } from 'rxjs';
import { LessThan } from 'typeorm';
import { StoreEvent } from '../stores/store.events';
import { TenancyPlugin } from '../tenancy/tenancy.plugin';
import { paymentsAdminApiExtensions, paymentsShopApiExtensions } from './api/api-extensions';
import { PaymentsAdminResolver } from './api/payments-admin.resolver';
import { PaymentsShopResolver } from './api/payments-shop.resolver';
import { StripeWebhookController } from './api/stripe-webhook.controller';
import { cardPaymentProcess } from './card-payment-process';
import { CardPaymentIntent } from './entities/card-payment-intent.entity';
import { PlatformFee } from './entities/platform-fee.entity';
import { StorePaymentAccount } from './entities/store-payment-account.entity';
import { StripeEvent } from './entities/stripe-event.entity';
import { OrderChangesInterceptor } from './order-changes.interceptor';
import { STRIPE_WEBHOOK_ROUTE } from './payment-codes';
import { rawBody } from './raw-body';
import { CardPaymentService } from './services/card-payments.service';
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

const reconcileCardPayments = new ScheduledTask({
    id: 'endofszn-reconcile-card-payments',
    description: 'Records, releases or cancels card payments no Stripe webhook reported, and resends refunds Stripe could not be reached for',
    schedule: '*/5 * * * *',
    async execute({ injector }) {
        return injector.get(CardPaymentService).reconcile();
    },
});

@VendurePlugin({
    imports: [PluginCommonModule, TenancyPlugin],
    entities: [StorePaymentAccount, PlatformFee, StripeEvent, CardPaymentIntent],
    providers: [
        StripeService,
        PlatformFeeService,
        StorePaymentsService,
        StripeCheckoutService,
        CardPaymentService,
        StripeWebhookService,
        { provide: APP_INTERCEPTOR, useClass: OrderChangesInterceptor },
    ],
    exports: [StorePaymentsService, PlatformFeeService, StripeCheckoutService, CardPaymentService],
    controllers: [StripeWebhookController],
    adminApiExtensions: { schema: paymentsAdminApiExtensions, resolvers: [PaymentsAdminResolver] },
    shopApiExtensions: { schema: paymentsShopApiExtensions, resolvers: [PaymentsShopResolver] },
    configuration: config => {
        config.paymentOptions.paymentMethodHandlers.push(stripeCardHandler);
        (config.paymentOptions.paymentMethodEligibilityCheckers ??= []).push(stripeAccountReadyChecker);
        (config.customFields.Order ??= []).push({ name: 'stripePaymentIntentId', type: 'string', internal: true, nullable: true });
        config.orderOptions.process = [...(config.orderOptions.process ?? []), cardPaymentProcess];
        config.schedulerOptions.tasks.push(removeOldStripeEvents, reconcileCardPayments);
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
        private eventBus: EventBus,
    ) {}

    async onApplicationBootstrap() {
        if (!this.processContext.isServer) {
            return;
        }
        await this.payments.alignPaymentMethods();
        this.eventBus
            .ofType(StoreEvent)
            .pipe(filter(event => event.type === 'updated' && 'address' in event.changes))
            .subscribe(event => {
                this.payments
                    .registerWalletDomain(event.ctx, event.store.id)
                    .catch(error => Logger.warn(`Registering the new address for wallets failed: ${String(error)}`, 'Payments'));
            });
        this.payments.alignWallets().catch(error => Logger.warn(`Aligning wallets failed: ${String(error)}`, 'Payments'));
    }
}
