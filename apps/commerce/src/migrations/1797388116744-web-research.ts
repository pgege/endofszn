import {MigrationInterface, QueryRunner} from "typeorm";

export class WebResearch1797388116744 implements MigrationInterface {

   public async up(queryRunner: QueryRunner): Promise<any> {
        await queryRunner.query(`CREATE TABLE "web_browser_session" ("createdAt" TIMESTAMP NOT NULL DEFAULT now(), "updatedAt" TIMESTAMP NOT NULL DEFAULT now(), "conversation" character varying NOT NULL, "provider" character varying(32) NOT NULL, "providerSessionId" character varying(255) NOT NULL, "endpoint" character varying(255), "device" character varying(16) NOT NULL, "tab" integer NOT NULL DEFAULT '0', "url" text NOT NULL DEFAULT '', "outline" text, "lastUsedAt" TIMESTAMP NOT NULL, "closedAt" TIMESTAMP, "id" SERIAL NOT NULL, "channelId" integer NOT NULL, "userId" integer NOT NULL, CONSTRAINT "PK_8d869e243c253138e7e835b7ef3" PRIMARY KEY ("id"))`, undefined);
        await queryRunner.query(`CREATE INDEX "IDX_c289fa8e545360e1e9d4195145" ON "web_browser_session" ("channelId", "closedAt") `, undefined);
        await queryRunner.query(`CREATE TABLE "web_research_use" ("createdAt" TIMESTAMP NOT NULL DEFAULT now(), "updatedAt" TIMESTAMP NOT NULL DEFAULT now(), "kind" character varying(16) NOT NULL, "id" SERIAL NOT NULL, "channelId" integer NOT NULL, CONSTRAINT "PK_9eac9d099d04722dda33e1fa004" PRIMARY KEY ("id"))`, undefined);
        await queryRunner.query(`CREATE INDEX "IDX_9aa85f4f983ed268c05f874d6d" ON "web_research_use" ("channelId", "kind", "createdAt") `, undefined);
        await queryRunner.query(`ALTER TABLE "web_browser_session" ADD CONSTRAINT "FK_ae689a71477d1064af04960bb90" FOREIGN KEY ("channelId") REFERENCES "channel"("id") ON DELETE CASCADE ON UPDATE NO ACTION`, undefined);
        await queryRunner.query(`ALTER TABLE "web_browser_session" ADD CONSTRAINT "FK_8e95800d0bd32aa359e56dd04a2" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE NO ACTION`, undefined);
        await queryRunner.query(`ALTER TABLE "web_research_use" ADD CONSTRAINT "FK_4961adff4d492ec0028649e9d85" FOREIGN KEY ("channelId") REFERENCES "channel"("id") ON DELETE CASCADE ON UPDATE NO ACTION`, undefined);
   }

   public async down(queryRunner: QueryRunner): Promise<any> {
        await queryRunner.query(`ALTER TABLE "web_research_use" DROP CONSTRAINT "FK_4961adff4d492ec0028649e9d85"`, undefined);
        await queryRunner.query(`ALTER TABLE "web_browser_session" DROP CONSTRAINT "FK_8e95800d0bd32aa359e56dd04a2"`, undefined);
        await queryRunner.query(`ALTER TABLE "web_browser_session" DROP CONSTRAINT "FK_ae689a71477d1064af04960bb90"`, undefined);
        await queryRunner.query(`DROP INDEX "public"."IDX_9aa85f4f983ed268c05f874d6d"`, undefined);
        await queryRunner.query(`DROP TABLE "web_research_use"`, undefined);
        await queryRunner.query(`DROP INDEX "public"."IDX_c289fa8e545360e1e9d4195145"`, undefined);
        await queryRunner.query(`DROP TABLE "web_browser_session"`, undefined);
   }

}
