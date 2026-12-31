import { DeepPartial, VendureEntity } from '@vendure/core';
import { Column, Entity, Index } from 'typeorm';

/** Statuses after which Stripe never moves a card payment again (or it's on its order for good). */
export const FINAL_INTENT_STATUSES = ['canceled', 'recorded', 'refunded'] as const;

/**
 * Every card payment (Stripe PaymentIntent) made for an order, not only the latest: a payment the shopper confirmed in
 * an old tab, or one made before the cart changed, is still found, and either recorded or released. `status` is
 * Stripe's last known status, or `recorded` once the payment is on its order, `refunded` once given back.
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

