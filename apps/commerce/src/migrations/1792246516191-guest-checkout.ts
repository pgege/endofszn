import { MigrationInterface, QueryRunner } from 'typeorm';

export class GuestCheckout1792246516191 implements MigrationInterface {
    name = 'GuestCheckout1792246516191';

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "customer" ADD "customFieldsGuestcheckout" boolean DEFAULT false`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "customer" DROP COLUMN "customFieldsGuestcheckout"`);
    }
}
