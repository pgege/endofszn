import { MigrationInterface, QueryRunner } from 'typeorm';

export class AssistantSessionWithoutDesign1792380000000 implements MigrationInterface {
    name = 'AssistantSessionWithoutDesign1792380000000';

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "assistant_session" DROP COLUMN "design"`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "assistant_session" ADD "design" character varying(64)`);
    }
}
