import { MigrationInterface, QueryRunner } from 'typeorm';

export class StorefrontEventDeployment1792350000000 implements MigrationInterface {
    name = 'StorefrontEventDeployment1792350000000';

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "storefront_event" ADD "deploymentId" character varying(36)`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "storefront_event" DROP COLUMN "deploymentId"`);
    }
}
