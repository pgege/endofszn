import { MigrationInterface, QueryRunner } from 'typeorm';

/** The store picture a chat file became, so adding the same file again reuses it instead of making a copy. */
export class AssistantFileAsset1798770000000 implements MigrationInterface {
  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "assistant_file" ADD "assetId" integer`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "assistant_file" DROP COLUMN "assetId"`);
  }
}
