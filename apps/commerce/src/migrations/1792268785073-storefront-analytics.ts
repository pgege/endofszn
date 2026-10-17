import { MigrationInterface, QueryRunner } from 'typeorm';

export class StorefrontAnalytics1792268785073 implements MigrationInterface {
    public async up(queryRunner: QueryRunner): Promise<any> {
        await queryRunner.query(
            `CREATE TABLE "storefront_event" ("createdAt" TIMESTAMP NOT NULL DEFAULT now(), "updatedAt" TIMESTAMP NOT NULL DEFAULT now(), "type" character varying(24) NOT NULL, "visitorId" character varying(36) NOT NULL, "sessionId" character varying(36) NOT NULL, "path" character varying(300) NOT NULL, "device" character varying(8) NOT NULL, "productId" integer, "metric" character varying(4), "value" double precision, "experimentId" integer, "variant" character varying(1), "id" SERIAL NOT NULL, "channelId" integer NOT NULL, CONSTRAINT "PK_a15934ddcc596de590140e6e1af" PRIMARY KEY ("id"))`,
            undefined,
        );
        await queryRunner.query(`CREATE INDEX "IDX_5cca533ff6c90991e6101a6e5e" ON "storefront_event" ("createdAt") `, undefined);
        await queryRunner.query(`CREATE INDEX "IDX_a2a57e69f22a5d17fcc87da478" ON "storefront_event" ("channelId", "type", "createdAt") `, undefined);
        await queryRunner.query(
            `CREATE TABLE "store_design_experiment" ("createdAt" TIMESTAMP NOT NULL DEFAULT now(), "updatedAt" TIMESTAMP NOT NULL DEFAULT now(), "status" character varying(8) NOT NULL, "visitorsNeeded" integer NOT NULL, "startedAt" TIMESTAMP NOT NULL, "stoppedAt" TIMESTAMP, "outcome" character varying(12), "id" SERIAL NOT NULL, "channelId" integer NOT NULL, "controlRevisionId" integer NOT NULL, "variantRevisionId" integer NOT NULL, CONSTRAINT "PK_e10a1cbaa4f3cb5671f42db2125" PRIMARY KEY ("id"))`,
            undefined,
        );
        await queryRunner.query(`CREATE INDEX "IDX_d4ebb02fc26ebff245a506191b" ON "store_design_experiment" ("channelId", "createdAt") `, undefined);
        await queryRunner.query(
            `CREATE UNIQUE INDEX "IDX_01639bbf91f6d3cf383c131eb1" ON "store_design_experiment" ("channelId") WHERE "status" = 'running'`,
            undefined,
        );
        await queryRunner.query(
            `ALTER TABLE "storefront_event" ADD CONSTRAINT "FK_6239d16212cf9c644f81b184c36" FOREIGN KEY ("channelId") REFERENCES "channel"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
            undefined,
        );
        await queryRunner.query(
            `ALTER TABLE "store_design_experiment" ADD CONSTRAINT "FK_d3682aec69d76359d771e7a1b7f" FOREIGN KEY ("channelId") REFERENCES "channel"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
            undefined,
        );
    }

    public async down(queryRunner: QueryRunner): Promise<any> {
        await queryRunner.query(`ALTER TABLE "store_design_experiment" DROP CONSTRAINT "FK_d3682aec69d76359d771e7a1b7f"`, undefined);
        await queryRunner.query(`ALTER TABLE "storefront_event" DROP CONSTRAINT "FK_6239d16212cf9c644f81b184c36"`, undefined);
        await queryRunner.query(`DROP INDEX "public"."IDX_01639bbf91f6d3cf383c131eb1"`, undefined);
        await queryRunner.query(`DROP INDEX "public"."IDX_d4ebb02fc26ebff245a506191b"`, undefined);
        await queryRunner.query(`DROP TABLE "store_design_experiment"`, undefined);
        await queryRunner.query(`DROP INDEX "public"."IDX_a2a57e69f22a5d17fcc87da478"`, undefined);
        await queryRunner.query(`DROP INDEX "public"."IDX_5cca533ff6c90991e6101a6e5e"`, undefined);
        await queryRunner.query(`DROP TABLE "storefront_event"`, undefined);
    }
}
