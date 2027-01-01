import { MigrationInterface, QueryRunner } from 'typeorm';

/** The chat message a file was attached with, so the assistant knows when and why it arrived however long the chat. */
export class AssistantFileMessage1798790000000 implements MigrationInterface {
  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "assistant_file" ADD "messageId" character varying(128)`);
    await queryRunner.query(`ALTER TABLE "assistant_file" ADD "messageText" character varying(200)`);
    await queryRunner.query(`CREATE INDEX "IDX_assistant_file_conversation" ON "assistant_file" ("conversation")`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX "public"."IDX_assistant_file_conversation"`);
    await queryRunner.query(`ALTER TABLE "assistant_file" DROP COLUMN "messageText"`);
    await queryRunner.query(`ALTER TABLE "assistant_file" DROP COLUMN "messageId"`);
  }
}
