import {MigrationInterface, QueryRunner} from "typeorm";

export class AssistantSkillUses1792107089163 implements MigrationInterface {

   public async up(queryRunner: QueryRunner): Promise<any> {
        await queryRunner.query(`CREATE TABLE "assistant_skill_use" ("createdAt" TIMESTAMP NOT NULL DEFAULT now(), "updatedAt" TIMESTAMP NOT NULL DEFAULT now(), "turnId" character varying(128), "runId" character varying(128), "skill" character varying(100) NOT NULL, "title" character varying(200) NOT NULL, "actor" character varying(32) NOT NULL, "userId" integer NOT NULL, "channelId" integer NOT NULL, "conversation" character varying NOT NULL, "id" SERIAL NOT NULL, CONSTRAINT "PK_14b1b70b090acec33a036d7efde" PRIMARY KEY ("id"))`, undefined);
        await queryRunner.query(`CREATE INDEX "IDX_bfea33cd4f31c5d459e1e2d89c" ON "assistant_skill_use" ("createdAt") `, undefined);
        await queryRunner.query(`CREATE INDEX "IDX_65842bd0138355bf7cfa323418" ON "assistant_skill_use" ("runId") `, undefined);
        await queryRunner.query(`CREATE INDEX "IDX_001eb4684c9a4d822b33b1344c" ON "assistant_skill_use" ("turnId") `, undefined);
        await queryRunner.query(`ALTER TABLE "store_audit_event" ADD "turnId" character varying(128)`, undefined);
   }

   public async down(queryRunner: QueryRunner): Promise<any> {
        await queryRunner.query(`ALTER TABLE "store_audit_event" DROP COLUMN "turnId"`, undefined);
        await queryRunner.query(`DROP INDEX "public"."IDX_001eb4684c9a4d822b33b1344c"`, undefined);
        await queryRunner.query(`DROP INDEX "public"."IDX_65842bd0138355bf7cfa323418"`, undefined);
        await queryRunner.query(`DROP INDEX "public"."IDX_bfea33cd4f31c5d459e1e2d89c"`, undefined);
        await queryRunner.query(`DROP TABLE "assistant_skill_use"`, undefined);
   }

}
