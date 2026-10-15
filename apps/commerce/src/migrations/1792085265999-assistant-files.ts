import {MigrationInterface, QueryRunner} from "typeorm";

export class AssistantFiles1792085265999 implements MigrationInterface {

   public async up(queryRunner: QueryRunner): Promise<any> {
        await queryRunner.query(`CREATE TABLE "assistant_file" ("createdAt" TIMESTAMP NOT NULL DEFAULT now(), "updatedAt" TIMESTAMP NOT NULL DEFAULT now(), "conversation" character varying NOT NULL, "name" character varying NOT NULL, "mimeType" character varying(128) NOT NULL, "size" integer NOT NULL, "storageKey" character varying NOT NULL, "id" SERIAL NOT NULL, "channelId" integer NOT NULL, "userId" integer NOT NULL, CONSTRAINT "PK_2fd4dbde0e2b237024bee1a5006" PRIMARY KEY ("id"))`, undefined);
        await queryRunner.query(`CREATE UNIQUE INDEX "IDX_1f830f205a98b4b20fb81e49a4" ON "assistant_file" ("storageKey") `, undefined);
        await queryRunner.query(`CREATE INDEX "IDX_715e989053c62edd36e564bde6" ON "assistant_file" ("userId", "createdAt") `, undefined);
        await queryRunner.query(`ALTER TABLE "assistant_file" ADD CONSTRAINT "FK_a0a50c7a7c7a4a706f2deef119b" FOREIGN KEY ("channelId") REFERENCES "channel"("id") ON DELETE CASCADE ON UPDATE NO ACTION`, undefined);
        await queryRunner.query(`ALTER TABLE "assistant_file" ADD CONSTRAINT "FK_b6a7b4a86dd3a15cbb21198e2df" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE NO ACTION`, undefined);
   }

   public async down(queryRunner: QueryRunner): Promise<any> {
        await queryRunner.query(`ALTER TABLE "assistant_file" DROP CONSTRAINT "FK_b6a7b4a86dd3a15cbb21198e2df"`, undefined);
        await queryRunner.query(`ALTER TABLE "assistant_file" DROP CONSTRAINT "FK_a0a50c7a7c7a4a706f2deef119b"`, undefined);
        await queryRunner.query(`DROP INDEX "public"."IDX_715e989053c62edd36e564bde6"`, undefined);
        await queryRunner.query(`DROP INDEX "public"."IDX_1f830f205a98b4b20fb81e49a4"`, undefined);
        await queryRunner.query(`DROP TABLE "assistant_file"`, undefined);
   }

}
