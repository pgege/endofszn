import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Every card payment made for an order (card_payment_intent). Card payments already on orders are recorded as such;
 * payments stored on carts that were never placed are added as `unknown`, so the reconciliation checks each with
 * Stripe and records or releases it.
 */
export class CardPaymentIntents1798686246120 implements MigrationInterface {
    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`CREATE TABLE "card_payment_intent" ("createdAt" TIMESTAMP NOT NULL DEFAULT now(), "updatedAt" TIMESTAMP NOT NULL DEFAULT now(), "intentId" character varying(255) NOT NULL, "orderId" integer NOT NULL, "orderCode" character varying(64) NOT NULL, "channelId" integer NOT NULL, "stripeAccountId" character varying(255) NOT NULL, "amount" integer NOT NULL, "currency" character varying(3) NOT NULL, "status" character varying(32) NOT NULL, "id" SERIAL NOT NULL, CONSTRAINT "UQ_285c0c4ab67c8a2196eee9cda5d" UNIQUE ("intentId"), CONSTRAINT "PK_98f3701cf06168f48cdc9f43db9" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE INDEX "IDX_ea0a36a66bf0178f7e5a0e8fec" ON "card_payment_intent" ("orderId") `);
        await queryRunner.query(`CREATE INDEX "IDX_1d2482b8660811a030d1ff84a5" ON "card_payment_intent" ("status", "updatedAt") `);
        // The store's channel of an order (every order is also in the default channel).
        const storeChannel = `(SELECT oc."channelId" FROM order_channels_channel oc JOIN channel c ON c.id = oc."channelId" WHERE oc."orderId" = o.id AND c.code <> '__default_channel__' LIMIT 1)`;
        await queryRunner.query(`
            INSERT INTO card_payment_intent ("intentId", "orderId", "orderCode", "channelId", "stripeAccountId", amount, currency, status)
            SELECT DISTINCT ON (p."transactionId") p."transactionId", o.id, o.code, ${storeChannel}, a."stripeAccountId", p.amount, lower(o."currencyCode"),
                   CASE WHEN p.state = 'Settled' THEN 'recorded' ELSE 'processing' END
            FROM payment p
            JOIN "order" o ON o.id = p."orderId"
            JOIN store_payment_account a ON a."channelId" = ${storeChannel}
            WHERE p."transactionId" LIKE 'pi\\_%' AND p.state IN ('Authorized', 'Settled')
            ORDER BY p."transactionId", p.id`);
        await queryRunner.query(`
            INSERT INTO card_payment_intent ("intentId", "orderId", "orderCode", "channelId", "stripeAccountId", amount, currency, status)
            SELECT o."customFieldsStripepaymentintentid", o.id, o.code, ${storeChannel}, a."stripeAccountId", o."subTotalWithTax" + o."shippingWithTax", lower(o."currencyCode"), 'unknown'
            FROM "order" o
            JOIN store_payment_account a ON a."channelId" = ${storeChannel}
            WHERE o."customFieldsStripepaymentintentid" IS NOT NULL AND o.active = true AND o."orderPlacedAt" IS NULL
              AND NOT EXISTS (SELECT 1 FROM card_payment_intent i WHERE i."intentId" = o."customFieldsStripepaymentintentid")`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`DROP INDEX "public"."IDX_1d2482b8660811a030d1ff84a5"`);
        await queryRunner.query(`DROP INDEX "public"."IDX_ea0a36a66bf0178f7e5a0e8fec"`);
        await queryRunner.query(`DROP TABLE "card_payment_intent"`);
    }
}
