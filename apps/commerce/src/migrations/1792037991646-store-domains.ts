import {MigrationInterface, QueryRunner} from "typeorm";

export class StoreDomains1792037991646 implements MigrationInterface {

   public async up(queryRunner: QueryRunner): Promise<any> {
        await queryRunner.query(`CREATE TABLE "store_domain" ("createdAt" TIMESTAMP NOT NULL DEFAULT now(), "updatedAt" TIMESTAMP NOT NULL DEFAULT now(), "hostname" character varying NOT NULL, "primary" boolean NOT NULL DEFAULT false, "redirectUntil" TIMESTAMP, "id" SERIAL NOT NULL, "channelId" integer NOT NULL, CONSTRAINT "PK_48d65130f6d0f9c48d4368bec9a" PRIMARY KEY ("id"))`, undefined);
        await queryRunner.query(`CREATE UNIQUE INDEX "IDX_8685a0d53ae573bc0331ae4540" ON "store_domain" ("hostname") `, undefined);
        await queryRunner.query(`CREATE UNIQUE INDEX "IDX_f7a7296386e0585104a69348d7" ON "store_domain" ("channelId") WHERE "primary"`, undefined);
        await queryRunner.query(`INSERT INTO "store_domain" ("hostname", "primary", "channelId")
            SELECT lower(domain."hostname"), domain."position" = 1, channel."id"
            FROM "channel" channel
            CROSS JOIN LATERAL json_array_elements_text(channel."customFieldsStorefrontdomains"::json) WITH ORDINALITY AS domain("hostname", "position")
            WHERE coalesce(channel."customFieldsStorefrontdomains", '') <> ''
            ON CONFLICT ("hostname") DO NOTHING`, undefined);
        await queryRunner.query(`ALTER TABLE "channel" DROP COLUMN "customFieldsStorefrontdomains"`, undefined);
        await queryRunner.query(`ALTER TABLE "store_domain" ADD CONSTRAINT "FK_383d2c7041771dd66c76253f025" FOREIGN KEY ("channelId") REFERENCES "channel"("id") ON DELETE CASCADE ON UPDATE NO ACTION`, undefined);
   }

   public async down(queryRunner: QueryRunner): Promise<any> {
        await queryRunner.query(`ALTER TABLE "store_domain" DROP CONSTRAINT "FK_383d2c7041771dd66c76253f025"`, undefined);
        await queryRunner.query(`ALTER TABLE "channel" ADD "customFieldsStorefrontdomains" text`, undefined);
        await queryRunner.query(`UPDATE "channel" channel SET "customFieldsStorefrontdomains" = (
            SELECT json_agg(domain."hostname" ORDER BY domain."primary" DESC, domain."id")::text
            FROM "store_domain" domain WHERE domain."channelId" = channel."id"
        )`, undefined);
        await queryRunner.query(`DROP INDEX "public"."IDX_f7a7296386e0585104a69348d7"`, undefined);
        await queryRunner.query(`DROP INDEX "public"."IDX_8685a0d53ae573bc0331ae4540"`, undefined);
        await queryRunner.query(`DROP TABLE "store_domain"`, undefined);
   }

}
