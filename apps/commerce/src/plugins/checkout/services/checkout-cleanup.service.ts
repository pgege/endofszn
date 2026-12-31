import { Injectable } from '@nestjs/common';
import { TransactionalConnection } from '@vendure/core';

const KEEP_DAYS = 30;
const PAYMENT_ATTEMPTS = ['Created', 'Declined', 'Error'];

@Injectable()
export class CheckoutCleanupService {
    constructor(private connection: TransactionalConnection) {}

    async removeAbandoned(): Promise<{ carts: number; guests: number }> {
        const cutoff = new Date(Date.now() - KEEP_DAYS * 86_400_000);
        return this.connection.rawConnection.transaction(async manager => {
            const carts: Array<{ id: number }> = await manager.query(
                `SELECT o.id FROM "order" o
                 WHERE o.active = true AND o.state IN ('AddingItems', 'ArrangingPayment') AND o."orderPlacedAt" IS NULL
                   AND o."updatedAt" < $1 AND o."aggregateOrderId" IS NULL
                   AND NOT EXISTS (SELECT 1 FROM "order" seller WHERE seller."aggregateOrderId" = o.id)
                   AND NOT EXISTS (SELECT 1 FROM payment p WHERE p."orderId" = o.id AND p.state <> ALL($2))
                   AND NOT EXISTS (SELECT 1 FROM card_payment_intent i WHERE i."orderId" = o.id AND i.status = ANY($3))`,
                // A cart with a card payment that took (or is taking) money is kept for the store's team. A hold alone
                // never becomes a charge without the order being placed, and the bank releases it within 7 days.
                [cutoff, PAYMENT_ATTEMPTS, ['succeeded', 'processing', 'needs_attention']],
            );
            const cartIds = carts.map(cart => cart.id);
            if (cartIds.length) {
                await manager.query(`UPDATE session SET "activeOrderId" = NULL WHERE "activeOrderId" = ANY($1)`, [cartIds]);
                await manager.query(`DELETE FROM payment WHERE "orderId" = ANY($1)`, [cartIds]);
                await manager.query(`DELETE FROM "order" WHERE id = ANY($1)`, [cartIds]);
            }
            const guests: Array<{ id: number }> = await manager.query(
                `SELECT c.id FROM customer c
                 WHERE c."customFieldsGuestcheckout" = true AND c."userId" IS NULL AND c."createdAt" < $1
                   AND NOT EXISTS (SELECT 1 FROM "order" o WHERE o."customerId" = c.id)`,
                [cutoff],
            );
            const guestIds = guests.map(guest => guest.id);
            if (guestIds.length) {
                await manager.query(`DELETE FROM address WHERE "customerId" = ANY($1)`, [guestIds]);
                await manager.query(`DELETE FROM customer WHERE id = ANY($1)`, [guestIds]);
            }
            return { carts: cartIds.length, guests: guestIds.length };
        });
    }
}
