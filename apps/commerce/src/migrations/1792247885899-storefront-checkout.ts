import { MigrationInterface, QueryRunner } from 'typeorm';

export class StorefrontCheckout1792247885899 implements MigrationInterface {
    name = 'StorefrontCheckout1792247885899';

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(
            `CREATE TABLE "store_checkout_settings" ("createdAt" TIMESTAMP NOT NULL DEFAULT now(), "updatedAt" TIMESTAMP NOT NULL DEFAULT now(), "phone" character varying(8) NOT NULL DEFAULT 'OPTIONAL', "company" character varying(8) NOT NULL DEFAULT 'HIDDEN', "marketingOptIn" boolean NOT NULL DEFAULT true, "marketingOptInLabel" character varying(120) NOT NULL DEFAULT 'Email me news and offers', "wallets" boolean NOT NULL DEFAULT true, "paymentLayout" character varying(10) NOT NULL DEFAULT 'TABS', "discountCode" character varying(10) NOT NULL DEFAULT 'COLLAPSED', "orderNotes" boolean NOT NULL DEFAULT false, "refundPolicyUrl" character varying(500), "privacyPolicyUrl" character varying(500), "termsUrl" character varying(500), "shippingPolicyUrl" character varying(500), "supportEmail" character varying(200), "supportPhone" character varying(40), "thankYouMessage" character varying(500), "id" SERIAL NOT NULL, "channelId" integer NOT NULL, CONSTRAINT "PK_045506ed2519ae159c835d95111" PRIMARY KEY ("id"))`,
        );
        await queryRunner.query(`CREATE UNIQUE INDEX "IDX_b51db58b10dc252854bc1f60b3" ON "store_checkout_settings" ("channelId") `);
        await queryRunner.query(
            `ALTER TABLE "store_checkout_settings" ADD CONSTRAINT "FK_b51db58b10dc252854bc1f60b35" FOREIGN KEY ("channelId") REFERENCES "channel"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
        );
        await queryRunner.query(`ALTER TABLE "store_payment_account" ADD "linkPayments" character varying(16)`);
        await queryRunner.query(`ALTER TABLE "store_payment_account" ADD "walletDomain" character varying(255)`);
        await queryRunner.query(`ALTER TABLE "order" ADD "customFieldsMarketingoptin" boolean`);
        await queryRunner.query(`ALTER TABLE "order" ADD "customFieldsShoppernote" text`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "order" DROP COLUMN "customFieldsShoppernote"`);
        await queryRunner.query(`ALTER TABLE "order" DROP COLUMN "customFieldsMarketingoptin"`);
        await queryRunner.query(`ALTER TABLE "store_payment_account" DROP COLUMN "walletDomain"`);
        await queryRunner.query(`ALTER TABLE "store_payment_account" DROP COLUMN "linkPayments"`);
        await queryRunner.query(`ALTER TABLE "store_checkout_settings" DROP CONSTRAINT "FK_b51db58b10dc252854bc1f60b35"`);
        await queryRunner.query(`DROP INDEX "public"."IDX_b51db58b10dc252854bc1f60b3"`);
        await queryRunner.query(`DROP TABLE "store_checkout_settings"`);
    }
}
