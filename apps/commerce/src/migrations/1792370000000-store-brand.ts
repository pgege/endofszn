import { MigrationInterface, QueryRunner } from 'typeorm';

export class StoreBrand1792370000000 implements MigrationInterface {
    name = 'StoreBrand1792370000000';

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(
            `CREATE TABLE "store_brand" ("createdAt" TIMESTAMP NOT NULL DEFAULT now(), "updatedAt" TIMESTAMP NOT NULL DEFAULT now(), "primary" character varying(7), "accent" character varying(7), "headingFont" character varying(16), "bodyFont" character varying(16), "radius" character varying(4), "id" SERIAL NOT NULL, "channelId" integer NOT NULL, "logoId" integer, CONSTRAINT "PK_44975627c87905e1cbf046a0532" PRIMARY KEY ("id"))`,
        );
        await queryRunner.query(`CREATE UNIQUE INDEX "IDX_35b0e72204d10f0a5ebb0baede" ON "store_brand" ("channelId") `);
        await queryRunner.query(
            `ALTER TABLE "store_brand" ADD CONSTRAINT "FK_35b0e72204d10f0a5ebb0baede0" FOREIGN KEY ("channelId") REFERENCES "channel"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
        );
        await queryRunner.query(
            `ALTER TABLE "store_brand" ADD CONSTRAINT "FK_165a7cc38d6a1c9bd233553486b" FOREIGN KEY ("logoId") REFERENCES "asset"("id") ON DELETE SET NULL ON UPDATE NO ACTION`,
        );
        if (await queryRunner.hasTable('store_design')) {
            await queryRunner.query(
                `INSERT INTO "store_brand" ("channelId", "primary", "headingFont", "bodyFont", "radius", "logoId")
                 SELECT d."channelId",
                        r.document::jsonb #>> '{tokens,color,primary,$value}',
                        r.document::jsonb #>> '{tokens,font,heading,$value}',
                        r.document::jsonb #>> '{tokens,font,body,$value}',
                        r.document::jsonb #>> '{tokens,radius,base,$value}',
                        a.id
                 FROM "store_design" d
                 JOIN "store_design_revision" r ON r.id = d."publishedRevisionId"
                 LEFT JOIN "asset" a ON 'asset:' || a.id = r.document::jsonb #>> '{header,logo}'`,
            );
        }
        await queryRunner.query(`DROP TABLE IF EXISTS "store_design_experiment", "store_design_review", "store_design_revision", "store_design" CASCADE`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "store_brand" DROP CONSTRAINT "FK_165a7cc38d6a1c9bd233553486b"`);
        await queryRunner.query(`ALTER TABLE "store_brand" DROP CONSTRAINT "FK_35b0e72204d10f0a5ebb0baede0"`);
        await queryRunner.query(`DROP INDEX "public"."IDX_35b0e72204d10f0a5ebb0baede"`);
        await queryRunner.query(`DROP TABLE "store_brand"`);
    }
}
