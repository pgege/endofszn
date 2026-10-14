import { MigrationInterface, QueryRunner } from 'typeorm';

export class EndPasswordSessions1792000000000 implements MigrationInterface {
    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`DELETE FROM "session" WHERE "authenticationStrategy" = 'native'`);
    }

    public async down(): Promise<void> {}
}
