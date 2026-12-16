import {MigrationInterface, QueryRunner} from "typeorm";

export class ChatFilesSandbox1797398182344 implements MigrationInterface {

   public async up(queryRunner: QueryRunner): Promise<any> {
        await queryRunner.query(`CREATE TABLE "files_run" ("createdAt" TIMESTAMP NOT NULL DEFAULT now(), "updatedAt" TIMESTAMP NOT NULL DEFAULT now(), "exitCode" integer NOT NULL, "ms" integer NOT NULL, "id" SERIAL NOT NULL, "channelId" integer NOT NULL, CONSTRAINT "PK_f789c25bf5098541b30d8db56f2" PRIMARY KEY ("id"))`, undefined);
        await queryRunner.query(`CREATE INDEX "IDX_a692715199e25b6f21afd361cc" ON "files_run" ("channelId", "createdAt") `, undefined);
        await queryRunner.query(`CREATE TABLE "files_session" ("createdAt" TIMESTAMP NOT NULL DEFAULT now(), "updatedAt" TIMESTAMP NOT NULL DEFAULT now(), "conversation" character varying NOT NULL, "provider" character varying(32) NOT NULL, "sandboxId" character varying(255) NOT NULL, "synced" text NOT NULL, "lastUsedAt" TIMESTAMP NOT NULL, "closedAt" TIMESTAMP, "id" SERIAL NOT NULL, "channelId" integer NOT NULL, "userId" integer NOT NULL, CONSTRAINT "PK_73ecff86bd2964ea1f8db5f671b" PRIMARY KEY ("id"))`, undefined);
        await queryRunner.query(`CREATE INDEX "IDX_31f0353a8314052d6b087d505a" ON "files_session" ("conversation", "closedAt") `, undefined);
        await queryRunner.query(`CREATE INDEX "IDX_1844698f5d66e5ac3bcf3448c8" ON "files_session" ("channelId", "closedAt") `, undefined);
        await queryRunner.query(`ALTER TABLE "assistant_file" ADD "status" character varying(16) NOT NULL DEFAULT 'ready'`, undefined);
        await queryRunner.query(`ALTER TABLE "assistant_file" ADD "uploadId" character varying(1024)`, undefined);
        await queryRunner.query(`ALTER TABLE "files_run" ADD CONSTRAINT "FK_55d398450f48da44467f1db4929" FOREIGN KEY ("channelId") REFERENCES "channel"("id") ON DELETE CASCADE ON UPDATE NO ACTION`, undefined);
        await queryRunner.query(`ALTER TABLE "files_session" ADD CONSTRAINT "FK_2d45460a63cc3a938f6a7f029c2" FOREIGN KEY ("channelId") REFERENCES "channel"("id") ON DELETE CASCADE ON UPDATE NO ACTION`, undefined);
        await queryRunner.query(`ALTER TABLE "files_session" ADD CONSTRAINT "FK_7a5c3b0f4ac811d996ae9215ebc" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE NO ACTION`, undefined);
   }

   public async down(queryRunner: QueryRunner): Promise<any> {
        await queryRunner.query(`ALTER TABLE "files_session" DROP CONSTRAINT "FK_7a5c3b0f4ac811d996ae9215ebc"`, undefined);
        await queryRunner.query(`ALTER TABLE "files_session" DROP CONSTRAINT "FK_2d45460a63cc3a938f6a7f029c2"`, undefined);
        await queryRunner.query(`ALTER TABLE "files_run" DROP CONSTRAINT "FK_55d398450f48da44467f1db4929"`, undefined);
        await queryRunner.query(`ALTER TABLE "assistant_file" DROP COLUMN "uploadId"`, undefined);
        await queryRunner.query(`ALTER TABLE "assistant_file" DROP COLUMN "status"`, undefined);
        await queryRunner.query(`DROP INDEX "public"."IDX_1844698f5d66e5ac3bcf3448c8"`, undefined);
        await queryRunner.query(`DROP INDEX "public"."IDX_31f0353a8314052d6b087d505a"`, undefined);
        await queryRunner.query(`DROP TABLE "files_session"`, undefined);
        await queryRunner.query(`DROP INDEX "public"."IDX_a692715199e25b6f21afd361cc"`, undefined);
        await queryRunner.query(`DROP TABLE "files_run"`, undefined);
   }

}
