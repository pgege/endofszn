import {MigrationInterface, QueryRunner} from "typeorm";

export class StoreTax1792184861766 implements MigrationInterface {

   public async up(queryRunner: QueryRunner): Promise<any> {
        await queryRunner.query(`CREATE TABLE "store_tax_category" ("createdAt" TIMESTAMP NOT NULL DEFAULT now(), "updatedAt" TIMESTAMP NOT NULL DEFAULT now(), "id" SERIAL NOT NULL, "channelId" integer NOT NULL, "taxCategoryId" integer NOT NULL, CONSTRAINT "PK_087276615a53d95ee40eeaaf792" PRIMARY KEY ("id"))`, undefined);
        await queryRunner.query(`CREATE UNIQUE INDEX "IDX_f2f7295d6e47c71c2b4f3f71b3" ON "store_tax_category" ("channelId") `, undefined);
        await queryRunner.query(`CREATE UNIQUE INDEX "IDX_6996d593e868b1bf07317a901f" ON "store_tax_category" ("taxCategoryId") `, undefined);
        await queryRunner.query(`ALTER TABLE "tax_rate" ALTER COLUMN "value" TYPE numeric(6,3)`, undefined);
        await queryRunner.query(`ALTER TABLE "store_tax_category" ADD CONSTRAINT "FK_f2f7295d6e47c71c2b4f3f71b38" FOREIGN KEY ("channelId") REFERENCES "channel"("id") ON DELETE CASCADE ON UPDATE NO ACTION`, undefined);
        await queryRunner.query(`ALTER TABLE "store_tax_category" ADD CONSTRAINT "FK_6996d593e868b1bf07317a901f2" FOREIGN KEY ("taxCategoryId") REFERENCES "tax_category"("id") ON DELETE CASCADE ON UPDATE NO ACTION`, undefined);
   }

   public async down(queryRunner: QueryRunner): Promise<any> {
        await queryRunner.query(`ALTER TABLE "store_tax_category" DROP CONSTRAINT "FK_6996d593e868b1bf07317a901f2"`, undefined);
        await queryRunner.query(`ALTER TABLE "store_tax_category" DROP CONSTRAINT "FK_f2f7295d6e47c71c2b4f3f71b38"`, undefined);
        await queryRunner.query(`ALTER TABLE "tax_rate" ALTER COLUMN "value" TYPE numeric(5,2)`, undefined);
        await queryRunner.query(`DROP INDEX "public"."IDX_6996d593e868b1bf07317a901f"`, undefined);
        await queryRunner.query(`DROP INDEX "public"."IDX_f2f7295d6e47c71c2b4f3f71b3"`, undefined);
        await queryRunner.query(`DROP TABLE "store_tax_category"`, undefined);
   }

}
