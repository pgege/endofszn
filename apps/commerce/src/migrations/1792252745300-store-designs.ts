import { MigrationInterface, QueryRunner } from 'typeorm';

export class StoreDesigns1792252745300 implements MigrationInterface {
    name = 'StoreDesigns1792252745300';

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(
            `CREATE TABLE "store_design" ("createdAt" TIMESTAMP NOT NULL DEFAULT now(), "updatedAt" TIMESTAMP NOT NULL DEFAULT now(), "revisionCount" integer NOT NULL DEFAULT '0', "publishedAt" TIMESTAMP, "scheduledAt" TIMESTAMP, "id" SERIAL NOT NULL, "channelId" integer NOT NULL, "draftRevisionId" integer, "publishedRevisionId" integer, "scheduledRevisionId" integer, CONSTRAINT "PK_87a351f199f14d0fcdc2a5075ab" PRIMARY KEY ("id"))`,
        );
        await queryRunner.query(`CREATE UNIQUE INDEX "IDX_3337ea263db297a5e405ba91b5" ON "store_design" ("channelId") `);
        await queryRunner.query(
            `CREATE TABLE "store_design_revision" ("createdAt" TIMESTAMP NOT NULL DEFAULT now(), "updatedAt" TIMESTAMP NOT NULL DEFAULT now(), "number" integer NOT NULL, "document" text NOT NULL, "changes" text NOT NULL DEFAULT '[]', "note" character varying(200), "author" character varying(200), "source" character varying(12) NOT NULL DEFAULT 'dashboard', "id" SERIAL NOT NULL, "channelId" integer NOT NULL, "basedOnId" integer, "createdById" integer, CONSTRAINT "PK_7737d7ab9f00324b379d7eec327" PRIMARY KEY ("id"))`,
        );
        await queryRunner.query(`CREATE UNIQUE INDEX "IDX_143d33ad7b3c92b14e25793617" ON "store_design_revision" ("channelId", "number") `);
        await queryRunner.query(
            `ALTER TABLE "store_design" ADD CONSTRAINT "FK_3337ea263db297a5e405ba91b5d" FOREIGN KEY ("channelId") REFERENCES "channel"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
        );
        await queryRunner.query(
            `ALTER TABLE "store_design_revision" ADD CONSTRAINT "FK_46f90719be8521d0f9321b893fb" FOREIGN KEY ("channelId") REFERENCES "channel"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
        );
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "store_design_revision" DROP CONSTRAINT "FK_46f90719be8521d0f9321b893fb"`);
        await queryRunner.query(`ALTER TABLE "store_design" DROP CONSTRAINT "FK_3337ea263db297a5e405ba91b5d"`);
        await queryRunner.query(`DROP INDEX "public"."IDX_143d33ad7b3c92b14e25793617"`);
        await queryRunner.query(`DROP TABLE "store_design_revision"`);
        await queryRunner.query(`DROP INDEX "public"."IDX_3337ea263db297a5e405ba91b5"`);
        await queryRunner.query(`DROP TABLE "store_design"`);
    }
}
