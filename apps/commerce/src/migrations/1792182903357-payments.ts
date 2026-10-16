import {MigrationInterface, QueryRunner} from "typeorm";

export class Payments1792182903357 implements MigrationInterface {

   public async up(queryRunner: QueryRunner): Promise<any> {
        await queryRunner.query(`CREATE TABLE "platform_fee" ("createdAt" TIMESTAMP NOT NULL DEFAULT now(), "updatedAt" TIMESTAMP NOT NULL DEFAULT now(), "key" character varying(40) NOT NULL, "mode" character varying(8) NOT NULL, "percentBps" integer NOT NULL DEFAULT '0', "fixedMinor" integer NOT NULL DEFAULT '0', "id" SERIAL NOT NULL, "channelId" integer, "updatedById" integer, CONSTRAINT "UQ_e492a45bb62594262860e3de2de" UNIQUE ("key"), CONSTRAINT "PK_543382477c71fa71870b22c6dd9" PRIMARY KEY ("id"))`, undefined);
        await queryRunner.query(`CREATE TABLE "store_payment_account" ("createdAt" TIMESTAMP NOT NULL DEFAULT now(), "updatedAt" TIMESTAMP NOT NULL DEFAULT now(), "stripeAccountId" character varying(64) NOT NULL, "cardPayments" character varying(16) NOT NULL DEFAULT 'pending', "payouts" character varying(16) NOT NULL DEFAULT 'pending', "requirementsDue" integer NOT NULL DEFAULT '0', "syncedAt" TIMESTAMP, "id" SERIAL NOT NULL, "channelId" integer NOT NULL, CONSTRAINT "UQ_741c661643d5b2bd937dcf4f33f" UNIQUE ("stripeAccountId"), CONSTRAINT "PK_3923f1019d39d910a862f33b633" PRIMARY KEY ("id"))`, undefined);
        await queryRunner.query(`CREATE UNIQUE INDEX "IDX_dc281b44ed8f8f000076cedb5c" ON "store_payment_account" ("channelId") `, undefined);
        await queryRunner.query(`CREATE TABLE "stripe_event" ("createdAt" TIMESTAMP NOT NULL DEFAULT now(), "updatedAt" TIMESTAMP NOT NULL DEFAULT now(), "eventId" character varying(255) NOT NULL, "type" character varying(120) NOT NULL, "account" character varying(64), "id" SERIAL NOT NULL, CONSTRAINT "UQ_6c51a65f76576570ad698a44fa8" UNIQUE ("eventId"), CONSTRAINT "PK_7a91ab435defe9ce0ee6fb6f7f7" PRIMARY KEY ("id"))`, undefined);
        await queryRunner.query(`CREATE INDEX "IDX_434c42d92b680228c6027c5ff1" ON "stripe_event" ("createdAt") `, undefined);
        await queryRunner.query(`ALTER TABLE "order" ADD "customFieldsStripepaymentintentid" character varying(255)`, undefined);
        await queryRunner.query(`ALTER TABLE "platform_fee" ADD CONSTRAINT "FK_bb6bff51cda3ffc901af65f273f" FOREIGN KEY ("channelId") REFERENCES "channel"("id") ON DELETE CASCADE ON UPDATE NO ACTION`, undefined);
        await queryRunner.query(`ALTER TABLE "platform_fee" ADD CONSTRAINT "FK_2b4d5aa83adb9ef591eed4a915a" FOREIGN KEY ("updatedById") REFERENCES "user"("id") ON DELETE SET NULL ON UPDATE NO ACTION`, undefined);
        await queryRunner.query(`ALTER TABLE "store_payment_account" ADD CONSTRAINT "FK_dc281b44ed8f8f000076cedb5ce" FOREIGN KEY ("channelId") REFERENCES "channel"("id") ON DELETE CASCADE ON UPDATE NO ACTION`, undefined);
   }

   public async down(queryRunner: QueryRunner): Promise<any> {
        await queryRunner.query(`ALTER TABLE "store_payment_account" DROP CONSTRAINT "FK_dc281b44ed8f8f000076cedb5ce"`, undefined);
        await queryRunner.query(`ALTER TABLE "platform_fee" DROP CONSTRAINT "FK_2b4d5aa83adb9ef591eed4a915a"`, undefined);
        await queryRunner.query(`ALTER TABLE "platform_fee" DROP CONSTRAINT "FK_bb6bff51cda3ffc901af65f273f"`, undefined);
        await queryRunner.query(`ALTER TABLE "order" DROP COLUMN "customFieldsStripepaymentintentid"`, undefined);
        await queryRunner.query(`DROP INDEX "public"."IDX_434c42d92b680228c6027c5ff1"`, undefined);
        await queryRunner.query(`DROP TABLE "stripe_event"`, undefined);
        await queryRunner.query(`DROP INDEX "public"."IDX_dc281b44ed8f8f000076cedb5c"`, undefined);
        await queryRunner.query(`DROP TABLE "store_payment_account"`, undefined);
        await queryRunner.query(`DROP TABLE "platform_fee"`, undefined);
   }

}
