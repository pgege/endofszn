import {MigrationInterface, QueryRunner} from "typeorm";

export class RoleCodesUnique1792045133622 implements MigrationInterface {

   public async up(queryRunner: QueryRunner): Promise<any> {
        await queryRunner.query(`CREATE UNIQUE INDEX "IDX_role_code" ON "role" ("code") `, undefined);
   }

   public async down(queryRunner: QueryRunner): Promise<any> {
        await queryRunner.query(`DROP INDEX "public"."IDX_role_code"`, undefined);
   }

}
