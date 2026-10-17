import { APP_INTERCEPTOR } from '@nestjs/core';
import { PluginCommonModule, ScheduledTask, VendurePlugin } from '@vendure/core';
import { checkoutShopApiExtensions } from './api/api-extensions';
import { CheckoutShopResolver } from './api/checkout-shop.resolver';
import { CheckoutCleanupService } from './services/checkout-cleanup.service';
import { OrderStatusService } from './services/order-status.service';
import { ShopLimitsService } from './services/shop-limits.service';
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
 * The platform-owned parts of buying from a store: guest order links, the
 * confirmation email's status link, abuse limits on the shop's checkout
 * operations, and cleanup of carts and guest records nobody came back to.
 */
@VendurePlugin({
    imports: [PluginCommonModule],
    providers: [OrderStatusService, CheckoutCleanupService, ShopLimitsService, { provide: APP_INTERCEPTOR, useClass: ShopLimitsInterceptor }],
    exports: [OrderStatusService, ShopLimitsService],
    shopApiExtensions: { schema: checkoutShopApiExtensions, resolvers: [CheckoutShopResolver] },
    configuration: config => {
        config.schedulerOptions.tasks.push(removeAbandonedCheckouts);
        return config;
    },
    compatibility: '^3.8.0',
})
export class CheckoutPlugin {}
