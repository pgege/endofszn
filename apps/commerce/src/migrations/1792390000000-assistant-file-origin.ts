import { MigrationInterface, QueryRunner } from 'typeorm';

export class AssistantFileOrigin1792390000000 implements MigrationInterface {
    name = 'AssistantFileOrigin1792390000000';

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "assistant_file" ADD "origin" character varying(16) NOT NULL DEFAULT 'upload'`);
        await queryRunner.query(`ALTER TABLE "assistant_file" ADD "madeWith" text`);
        await queryRunner.query(`CREATE INDEX "IDX_25e01d113b36d10f3ccb96886c" ON "assistant_file" ("channelId", "origin", "createdAt") `);
        await queryRunner.query(`UPDATE "assistant_file" SET "origin" = 'screenshot' WHERE "name" ~ '^screenshot-[0-9]+\\.(png|jpg|webp)$'`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`DROP INDEX "public"."IDX_25e01d113b36d10f3ccb96886c"`);
        await queryRunner.query(`ALTER TABLE "assistant_file" DROP COLUMN "madeWith"`);
        await queryRunner.query(`ALTER TABLE "assistant_file" DROP COLUMN "origin"`);
    }
}
