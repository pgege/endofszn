import { MigrationInterface, QueryRunner } from 'typeorm';

export class DropStudioContent1792360000000 implements MigrationInterface {
    name = 'DropStudioContent1792360000000';

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`DROP TABLE IF EXISTS "studio_design_content_revision"`);
        await queryRunner.query(`DROP TABLE IF EXISTS "studio_design_content"`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(
            `CREATE TABLE "studio_design_content" ("createdAt" TIMESTAMP NOT NULL DEFAULT now(), "updatedAt" TIMESTAMP NOT NULL DEFAULT now(), "channelId" integer NOT NULL, "design" character varying(64) NOT NULL, "draft" text NOT NULL, "draftRevision" integer NOT NULL DEFAULT '0', "published" text, "publishedRevision" integer, "publishedAt" TIMESTAMP, "id" SERIAL NOT NULL, CONSTRAINT "PK_fbb8b61d5d21a5a189e328a5a5e" PRIMARY KEY ("id"))`,
        );
        await queryRunner.query(`CREATE UNIQUE INDEX "IDX_955a537d9ab47002417849af36" ON "studio_design_content" ("channelId", "design") `);
        await queryRunner.query(
            `CREATE TABLE "studio_design_content_revision" ("createdAt" TIMESTAMP NOT NULL DEFAULT now(), "updatedAt" TIMESTAMP NOT NULL DEFAULT now(), "contentId" integer NOT NULL, "number" integer NOT NULL, "values" text NOT NULL, "message" character varying(300), "authorUserId" integer, "source" character varying(16) NOT NULL, "id" SERIAL NOT NULL, CONSTRAINT "PK_3f2583e5c52916e20a82510715a" PRIMARY KEY ("id"))`,
        );
        await queryRunner.query(`CREATE UNIQUE INDEX "IDX_4e96dd6b4e6be1e68b2fabb73e" ON "studio_design_content_revision" ("contentId", "number") `);
    }
}
