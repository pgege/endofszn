import { MigrationInterface, QueryRunner } from 'typeorm';

export class CheckoutEmail1792248193647 implements MigrationInterface {
    name = 'CheckoutEmail1792248193647';

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "order" ADD "customFieldsCheckoutemail" character varying(255)`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "order" DROP COLUMN "customFieldsCheckoutemail"`);
    }
}
