import {MigrationInterface, QueryRunner} from "typeorm";

export class AssistantApprovals1792040781157 implements MigrationInterface {

   public async up(queryRunner: QueryRunner): Promise<any> {
        await queryRunner.query(`CREATE TABLE "assistant_approval" ("createdAt" TIMESTAMP NOT NULL DEFAULT now(), "updatedAt" TIMESTAMP NOT NULL DEFAULT now(), "request" character varying(64) NOT NULL, "status" character varying(16) NOT NULL, "conversation" character varying NOT NULL, "api" character varying(8) NOT NULL, "subjectKey" character varying NOT NULL, "subjectLabel" character varying NOT NULL, "scopes" text NOT NULL, "mutation" character varying NOT NULL, "callHash" character varying(64) NOT NULL, "document" text NOT NULL, "variables" text, "scope" character varying(8), "approvedCallHash" character varying(64), "reason" text, "decidedAt" TIMESTAMP, "expiresAt" TIMESTAMP, "usedAt" TIMESTAMP, "revokedAt" TIMESTAMP, "id" SERIAL NOT NULL, "userId" integer NOT NULL, "channelId" integer NOT NULL, CONSTRAINT "PK_f95ef8e8fef363968ad8dc5681d" PRIMARY KEY ("id"))`, undefined);
        await queryRunner.query(`CREATE UNIQUE INDEX "IDX_030c9a549c938b14ff49891f81" ON "assistant_approval" ("request") `, undefined);
        await queryRunner.query(`CREATE INDEX "IDX_9249ba21f30ef5e42a4deb8b99" ON "assistant_approval" ("userId", "conversation", "status") `, undefined);
        await queryRunner.query(`ALTER TABLE "assistant_approval" ADD CONSTRAINT "FK_d2813b5449e1f68f365db2c4ccd" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE NO ACTION`, undefined);
        await queryRunner.query(`ALTER TABLE "assistant_approval" ADD CONSTRAINT "FK_742e57e8e9b421297cac4ec7592" FOREIGN KEY ("channelId") REFERENCES "channel"("id") ON DELETE CASCADE ON UPDATE NO ACTION`, undefined);
   }

   public async down(queryRunner: QueryRunner): Promise<any> {
        await queryRunner.query(`ALTER TABLE "assistant_approval" DROP CONSTRAINT "FK_742e57e8e9b421297cac4ec7592"`, undefined);
        await queryRunner.query(`ALTER TABLE "assistant_approval" DROP CONSTRAINT "FK_d2813b5449e1f68f365db2c4ccd"`, undefined);
        await queryRunner.query(`DROP INDEX "public"."IDX_9249ba21f30ef5e42a4deb8b99"`, undefined);
        await queryRunner.query(`DROP INDEX "public"."IDX_030c9a549c938b14ff49891f81"`, undefined);
        await queryRunner.query(`DROP TABLE "assistant_approval"`, undefined);
   }

}
