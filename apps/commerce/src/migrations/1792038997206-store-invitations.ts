import {MigrationInterface, QueryRunner} from "typeorm";

export class StoreInvitations1792038997206 implements MigrationInterface {

   public async up(queryRunner: QueryRunner): Promise<any> {
        await queryRunner.query(`CREATE TABLE "store_invitation" ("createdAt" TIMESTAMP NOT NULL DEFAULT now(), "updatedAt" TIMESTAMP NOT NULL DEFAULT now(), "emailAddress" character varying NOT NULL, "role" character varying(16) NOT NULL, "expiresAt" TIMESTAMP NOT NULL, "revokedAt" TIMESTAMP, "acceptedAt" TIMESTAMP, "id" SERIAL NOT NULL, "channelId" integer NOT NULL, "invitedById" integer, "acceptedById" integer, CONSTRAINT "PK_0e36040672bc7abb9d6085164f0" PRIMARY KEY ("id"))`, undefined);
        await queryRunner.query(`CREATE INDEX "IDX_c8541a493bf94c068d6c66ae0a" ON "store_invitation" ("emailAddress") `, undefined);
        await queryRunner.query(`CREATE UNIQUE INDEX "IDX_8cb45d88002e07407526c9710c" ON "store_invitation" ("channelId", "emailAddress") WHERE "acceptedAt" IS NULL AND "revokedAt" IS NULL`, undefined);
        await queryRunner.query(`ALTER TABLE "store_invitation" ADD CONSTRAINT "FK_6952bf3e4e215f04c1f44796ef2" FOREIGN KEY ("channelId") REFERENCES "channel"("id") ON DELETE CASCADE ON UPDATE NO ACTION`, undefined);
        await queryRunner.query(`ALTER TABLE "store_invitation" ADD CONSTRAINT "FK_6269c83fbd1ea2041e187423c90" FOREIGN KEY ("invitedById") REFERENCES "user"("id") ON DELETE SET NULL ON UPDATE NO ACTION`, undefined);
        await queryRunner.query(`ALTER TABLE "store_invitation" ADD CONSTRAINT "FK_aa44b723d1b3feaea9d888ed3de" FOREIGN KEY ("acceptedById") REFERENCES "user"("id") ON DELETE SET NULL ON UPDATE NO ACTION`, undefined);
   }

   public async down(queryRunner: QueryRunner): Promise<any> {
        await queryRunner.query(`ALTER TABLE "store_invitation" DROP CONSTRAINT "FK_aa44b723d1b3feaea9d888ed3de"`, undefined);
        await queryRunner.query(`ALTER TABLE "store_invitation" DROP CONSTRAINT "FK_6269c83fbd1ea2041e187423c90"`, undefined);
        await queryRunner.query(`ALTER TABLE "store_invitation" DROP CONSTRAINT "FK_6952bf3e4e215f04c1f44796ef2"`, undefined);
        await queryRunner.query(`DROP INDEX "public"."IDX_8cb45d88002e07407526c9710c"`, undefined);
        await queryRunner.query(`DROP INDEX "public"."IDX_c8541a493bf94c068d6c66ae0a"`, undefined);
        await queryRunner.query(`DROP TABLE "store_invitation"`, undefined);
   }

}
