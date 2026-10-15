import {MigrationInterface, QueryRunner} from "typeorm";

export class AssistantSessions1792039721720 implements MigrationInterface {

   public async up(queryRunner: QueryRunner): Promise<any> {
        await queryRunner.query(`CREATE TABLE "assistant_session" ("createdAt" TIMESTAMP NOT NULL DEFAULT now(), "updatedAt" TIMESTAMP NOT NULL DEFAULT now(), "actor" character varying(32) NOT NULL, "runtime" character varying, "parentSessionId" integer NOT NULL, "conversation" character varying NOT NULL, "expiresAt" TIMESTAMP NOT NULL, "id" SERIAL NOT NULL, "sessionId" integer NOT NULL, "userId" integer NOT NULL, "channelId" integer NOT NULL, CONSTRAINT "PK_4b1febf5083f9af10be6c810c44" PRIMARY KEY ("id"))`, undefined);
        await queryRunner.query(`CREATE UNIQUE INDEX "IDX_b0c22e4e1c8c91862cb52cea71" ON "assistant_session" ("sessionId") `, undefined);
        await queryRunner.query(`CREATE INDEX "IDX_ed68a20fca7aeed5ff7f70d75b" ON "assistant_session" ("parentSessionId", "conversation") `, undefined);
        await queryRunner.query(`ALTER TABLE "assistant_session" ADD CONSTRAINT "FK_b0c22e4e1c8c91862cb52cea717" FOREIGN KEY ("sessionId") REFERENCES "session"("id") ON DELETE CASCADE ON UPDATE NO ACTION`, undefined);
        await queryRunner.query(`ALTER TABLE "assistant_session" ADD CONSTRAINT "FK_1f8c9695a70aec66a5dc61f2a6a" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE NO ACTION`, undefined);
        await queryRunner.query(`ALTER TABLE "assistant_session" ADD CONSTRAINT "FK_cf106a71a3ec03b9fa43787e3e7" FOREIGN KEY ("channelId") REFERENCES "channel"("id") ON DELETE CASCADE ON UPDATE NO ACTION`, undefined);
   }

   public async down(queryRunner: QueryRunner): Promise<any> {
        await queryRunner.query(`ALTER TABLE "assistant_session" DROP CONSTRAINT "FK_cf106a71a3ec03b9fa43787e3e7"`, undefined);
        await queryRunner.query(`ALTER TABLE "assistant_session" DROP CONSTRAINT "FK_1f8c9695a70aec66a5dc61f2a6a"`, undefined);
        await queryRunner.query(`ALTER TABLE "assistant_session" DROP CONSTRAINT "FK_b0c22e4e1c8c91862cb52cea717"`, undefined);
        await queryRunner.query(`DROP INDEX "public"."IDX_ed68a20fca7aeed5ff7f70d75b"`, undefined);
        await queryRunner.query(`DROP INDEX "public"."IDX_b0c22e4e1c8c91862cb52cea71"`, undefined);
        await queryRunner.query(`DROP TABLE "assistant_session"`, undefined);
   }

}
