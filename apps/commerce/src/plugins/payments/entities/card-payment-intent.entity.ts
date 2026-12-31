import { DeepPartial, VendureEntity } from '@vendure/core';
import { Column, Entity, Index } from 'typeorm';

/**
 * Statuses after which nothing is done with a card payment automatically: Stripe never moves it again, it's on its
 * order for good, or it was charged but couldn't be placed and is with the store's team (`needs_attention`).
 */
export const FINAL_INTENT_STATUSES = ['canceled', 'recorded', 'refunded', 'needs_attention'] as const;

/**
 * Every card payment (Stripe PaymentIntent) made for an order, not only the latest: a payment the shopper confirmed in
 * an old tab, or one made before the cart changed, is still found, and either recorded or its hold cancelled. `status`
 * is Stripe's last known status, or `recorded` once the payment is on its order, `needs_attention` when it was charged
 * but couldn't be placed, and `refunded` once a person refunded it from the order.
 */
@Entity()
@Index(['status', 'updatedAt'])
export class CardPaymentIntent extends VendureEntity {
    constructor(input?: DeepPartial<CardPaymentIntent>) {
        super(input);
    }

    @Column({ type: 'varchar', length: 255, unique: true })
    intentId: string;

    @Index()
    @Column()
    orderId: number;

    @Column({ type: 'varchar', length: 64 })
    orderCode: string;

    @Column()
    channelId: number;

    @Column({ type: 'varchar', length: 255 })
    stripeAccountId: string;

    @Column()
    amount: number;

    @Column({ type: 'varchar', length: 3 })
    currency: string;

    @Column({ type: 'varchar', length: 32 })
    status: string;
}

