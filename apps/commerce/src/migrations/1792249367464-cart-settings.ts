import { MigrationInterface, QueryRunner } from 'typeorm';

export class CartSettings1792249367464 implements MigrationInterface {
    name = 'CartSettings1792249367464';

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(
            `CREATE TABLE "store_cart_settings" ("createdAt" TIMESTAMP NOT NULL DEFAULT now(), "updatedAt" TIMESTAMP NOT NULL DEFAULT now(), "mode" character varying(8) NOT NULL DEFAULT 'BOTH', "onAdd" character varying(12) NOT NULL DEFAULT 'OPEN_DRAWER', "freeShippingThresholds" text NOT NULL DEFAULT '[]', "addOnSource" character varying(12) NOT NULL DEFAULT 'NONE', "addOnCollectionId" character varying(40), "addOnProductIds" text NOT NULL DEFAULT '[]', "addOnMax" integer NOT NULL DEFAULT '3', "addOnLabel" character varying(60) NOT NULL DEFAULT 'Pairs well with', "wallets" boolean NOT NULL DEFAULT true, "discountCode" boolean NOT NULL DEFAULT false, "orderNotes" boolean NOT NULL DEFAULT false, "trustLine" character varying(200), "emptyCartLinks" text NOT NULL DEFAULT '[]', "id" SERIAL NOT NULL, "channelId" integer NOT NULL, CONSTRAINT "PK_f61be1043b0b961e269962e6c6b" PRIMARY KEY ("id"))`,
        );
        await queryRunner.query(`CREATE UNIQUE INDEX "IDX_1233b874e4cf0d1089522606b8" ON "store_cart_settings" ("channelId") `);
        await queryRunner.query(
            `ALTER TABLE "store_cart_settings" ADD CONSTRAINT "FK_1233b874e4cf0d1089522606b8e" FOREIGN KEY ("channelId") REFERENCES "channel"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
        );
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "store_cart_settings" DROP CONSTRAINT "FK_1233b874e4cf0d1089522606b8e"`);
        await queryRunner.query(`DROP INDEX "public"."IDX_1233b874e4cf0d1089522606b8"`);
        await queryRunner.query(`DROP TABLE "store_cart_settings"`);
    }
}
