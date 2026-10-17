import { MigrationInterface, QueryRunner } from 'typeorm';

export class StoreDesignReviews1792262000000 implements MigrationInterface {
    name = 'StoreDesignReviews1792262000000';

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(
            `CREATE TABLE "store_design_review" ("createdAt" TIMESTAMP NOT NULL DEFAULT now(), "updatedAt" TIMESTAMP NOT NULL DEFAULT now(), "revisionNumber" integer, "url" character varying(500) NOT NULL, "summary" character varying(400) NOT NULL, "findings" text NOT NULL, "source" character varying(12) NOT NULL, "id" SERIAL NOT NULL, "channelId" integer NOT NULL, CONSTRAINT "PK_e1ab02735e7bb38448f89e5ce10" PRIMARY KEY ("id"))`,
        );
        await queryRunner.query(`CREATE INDEX "IDX_a7edf5f7b066169e70cc7810e3" ON "store_design_review" ("channelId", "createdAt") `);
        await queryRunner.query(
            `ALTER TABLE "store_design_review" ADD CONSTRAINT "FK_10a945dd8b97ecd668a64dc3a7b" FOREIGN KEY ("channelId") REFERENCES "channel"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
        );
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "store_design_review" DROP CONSTRAINT "FK_10a945dd8b97ecd668a64dc3a7b"`);
        await queryRunner.query(`DROP INDEX "public"."IDX_a7edf5f7b066169e70cc7810e3"`);
        await queryRunner.query(`DROP TABLE "store_design_review"`);
    }
}
