import { MigrationInterface, QueryRunner } from 'typeorm';

export class BuilderAssistant1792330000000 implements MigrationInterface {
    public async up(queryRunner: QueryRunner): Promise<any> {
        await queryRunner.query(`ALTER TABLE "assistant_session" ADD "design" character varying(64)`, undefined);
    }

    public async down(queryRunner: QueryRunner): Promise<any> {
        await queryRunner.query(`ALTER TABLE "assistant_session" DROP COLUMN "design"`, undefined);
    }
}
