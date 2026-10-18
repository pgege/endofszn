import { APP_INTERCEPTOR } from '@nestjs/core';
import { LanguageCode, PluginCommonModule, ScheduledTask, VendurePlugin } from '@vendure/core';
import { PaymentsPlugin } from '../payments/payments.plugin';
import { checkoutAdminApiExtensions, checkoutShopApiExtensions } from './api/api-extensions';
import { CheckoutAdminResolver } from './api/checkout-admin.resolver';
import { CheckoutShopResolver } from './api/checkout-shop.resolver';
import { StoreCartSettings } from './entities/store-cart-settings.entity';
import { StoreCheckoutSettings } from './entities/store-checkout-settings.entity';
import { CartAddOnsService } from './services/cart-add-ons.service';
import { CheckoutCleanupService } from './services/checkout-cleanup.service';
import { StoreCartSettingsService } from './services/store-cart-settings.service';
import { StorefrontCartService } from './services/storefront-cart.service';
import { OrderStatusService } from './services/order-status.service';
import { ShopLimitsService } from './services/shop-limits.service';
import { CheckoutHandoffService } from './services/checkout-handoff.service';
import { StoreCheckoutSettingsService } from './services/store-checkout-settings.service';
import { StorefrontCheckoutService } from './services/storefront-checkout.service';
import { ShopLimitsInterceptor } from './shop-limits.interceptor';

const removeAbandonedCheckouts = new ScheduledTask({
    id: 'endofszn-remove-abandoned-checkouts',
    description: 'Removes carts left for 30 days, and guest records with no order left',
    schedule: cron => cron.everyDayAt(4, 0),
    async execute({ injector }) {
        return injector.get(CheckoutCleanupService).removeAbandoned();
    },
});

/**
 * The platform-owned parts of buying from a store: the shared checkout's
 * settings, guest order links, the confirmation email's status link, abuse
 * limits on the shop's checkout operations, and cleanup of carts and guest
 * records nobody came back to.
 */
@VendurePlugin({
    imports: [PluginCommonModule, PaymentsPlugin],
    entities: [StoreCheckoutSettings, StoreCartSettings],
    providers: [
        OrderStatusService,
        CheckoutCleanupService,
        ShopLimitsService,
        CheckoutHandoffService,
        StoreCheckoutSettingsService,
        StorefrontCheckoutService,
        StoreCartSettingsService,
        CartAddOnsService,
        StorefrontCartService,
        { provide: APP_INTERCEPTOR, useClass: ShopLimitsInterceptor },
    ],
    exports: [OrderStatusService, ShopLimitsService, StoreCheckoutSettingsService, StoreCartSettingsService],
    adminApiExtensions: { schema: checkoutAdminApiExtensions, resolvers: [CheckoutAdminResolver] },
    shopApiExtensions: { schema: checkoutShopApiExtensions, resolvers: [CheckoutShopResolver] },
    configuration: config => {
        config.schedulerOptions.tasks.push(removeAbandonedCheckouts);
        config.customFields.Order.push(
            {
                name: 'checkoutEmail',
                type: 'string',
                nullable: true,
                public: true,
                label: [{ languageCode: LanguageCode.en, value: 'Email typed at checkout' }],
                description: [
                    {
                        languageCode: LanguageCode.en,
                        value: "Keeps a guest's email with the cart while they check out; the order's customer is set only when they pay",
                    },
                ],
                validate: (value: string | null) => (value && value.length > 255 ? 'An email can be up to 255 characters' : undefined),
            },
            {
                name: 'marketingOptIn',
                type: 'boolean',
                nullable: true,
                public: true,
                label: [{ languageCode: LanguageCode.en, value: 'Marketing email' }],
                description: [{ languageCode: LanguageCode.en, value: 'Whether the shopper ticked the box at checkout to get marketing email' }],
            },
            {
                name: 'shopperNote',
                type: 'text',
                nullable: true,
                public: true,
                label: [{ languageCode: LanguageCode.en, value: 'Note from the shopper' }],
                validate: (value: string | null) => (value && value.length > 500 ? 'A note can be up to 500 characters' : undefined),
            },
        );
        return config;
    },
    dashboard: './dashboard/index.tsx',
    compatibility: '^3.8.0',
})
export class CheckoutPlugin {}
