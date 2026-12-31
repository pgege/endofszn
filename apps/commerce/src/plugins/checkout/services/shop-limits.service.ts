import { Injectable, OnModuleDestroy } from '@nestjs/common';
import { Logger } from '@vendure/core';
import Redis from 'ioredis';
import { redisConnection } from '../../../redis';

const WINDOW_SECONDS = 600;

/** Attempts per shopper session (or per address before a session exists) every 10 minutes. */
export const SHOP_LIMITS: Record<string, number> = {
    addItemToOrder: 300,
    setCustomerForOrder: 10,
    applyCouponCode: 20,
    createStripePaymentIntent: 20,
    completeCardPayment: 60,
    reopenCheckout: 60,
    addPaymentToOrder: 20,
    orderStatusLink: 10,
    recordStorefrontEvents: 200,
    createCheckoutLink: 60,
    createOrdersLink: 60,
    redeemCheckoutLink: 20,
};

@Injectable()
export class ShopLimitsService implements OnModuleDestroy {
    private readonly redis = new Redis({ ...redisConnection, lazyConnect: true, maxRetriesPerRequest: 1 });

    async allow(operation: string, key: string): Promise<boolean> {
        const limit = SHOP_LIMITS[operation];
        if (!limit) {
            return true;
        }
        const bucket = `endofszn:shop-limit:${operation}:${key}:${Math.floor(Date.now() / 1000 / WINDOW_SECONDS)}`;
        try {
            const results = await this.redis.multi().incr(bucket).expire(bucket, WINDOW_SECONDS).exec();
            return Number(results?.[0]?.[1] ?? 0) <= limit;
        } catch (error) {
            Logger.warn(`Shop limits are unavailable, allowing ${operation}: ${String(error)}`, 'ShopLimits');
            return true;
        }
    }

    onModuleDestroy() {
        this.redis.disconnect();
    }
}
