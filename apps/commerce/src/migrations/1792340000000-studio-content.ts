import { MigrationInterface, QueryRunner } from 'typeorm';

export class StudioContent1792340000000 implements MigrationInterface {
    name = 'StudioContent1792340000000';

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(
            `CREATE TABLE "studio_design_content" ("createdAt" TIMESTAMP NOT NULL DEFAULT now(), "updatedAt" TIMESTAMP NOT NULL DEFAULT now(), "channelId" integer NOT NULL, "design" character varying(64) NOT NULL, "draft" text NOT NULL, "draftRevision" integer NOT NULL DEFAULT '0', "published" text, "publishedRevision" integer, "publishedAt" TIMESTAMP, "id" SERIAL NOT NULL, CONSTRAINT "PK_fbb8b61d5d21a5a189e328a5a5e" PRIMARY KEY ("id"))`,
        );
        await queryRunner.query(`CREATE UNIQUE INDEX "IDX_955a537d9ab47002417849af36" ON "studio_design_content" ("channelId", "design") `);
        await queryRunner.query(
            `CREATE TABLE "studio_design_content_revision" ("createdAt" TIMESTAMP NOT NULL DEFAULT now(), "updatedAt" TIMESTAMP NOT NULL DEFAULT now(), "contentId" integer NOT NULL, "number" integer NOT NULL, "values" text NOT NULL, "message" character varying(300), "authorUserId" integer, "source" character varying(16) NOT NULL, "id" SERIAL NOT NULL, CONSTRAINT "PK_3f2583e5c52916e20a82510715a" PRIMARY KEY ("id"))`,
        );
        await queryRunner.query(`CREATE UNIQUE INDEX "IDX_4e96dd6b4e6be1e68b2fabb73e" ON "studio_design_content_revision" ("contentId", "number") `);
        await queryRunner.query(`ALTER TABLE "order" ADD "customFieldsPreviewdesign" character varying(255)`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "order" DROP COLUMN "customFieldsPreviewdesign"`);
        await queryRunner.query(`DROP INDEX "public"."IDX_4e96dd6b4e6be1e68b2fabb73e"`);
        await queryRunner.query(`DROP TABLE "studio_design_content_revision"`);
        await queryRunner.query(`DROP INDEX "public"."IDX_955a537d9ab47002417849af36"`);
        await queryRunner.query(`DROP TABLE "studio_design_content"`);
    }
}
