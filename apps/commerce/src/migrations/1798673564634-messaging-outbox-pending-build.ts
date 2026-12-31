import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * The outbox builds some payloads after the change commits (`pendingBuild`), leaves events messaging refused
 * (`refusedAt`), and is swept by when rows last changed (index on deliveredAt, updatedAt).
 */
export class MessagingOutboxPendingBuild1798673564634 implements MigrationInterface {
    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`DROP INDEX "public"."IDX_84f9d32fac898147a346d2ef23"`);
        await queryRunner.query(`ALTER TABLE "messaging_outbox" ADD "pendingBuild" text`);
        await queryRunner.query(`ALTER TABLE "messaging_outbox" ADD "refusedAt" TIMESTAMP`);
        await queryRunner.query(`CREATE INDEX "IDX_5f796be65132a555bed34a62e0" ON "messaging_outbox" ("deliveredAt", "updatedAt") `);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`DROP INDEX "public"."IDX_5f796be65132a555bed34a62e0"`);
        await queryRunner.query(`ALTER TABLE "messaging_outbox" DROP COLUMN "refusedAt"`);
        await queryRunner.query(`ALTER TABLE "messaging_outbox" DROP COLUMN "pendingBuild"`);
        await queryRunner.query(`CREATE INDEX "IDX_84f9d32fac898147a346d2ef23" ON "messaging_outbox" ("deliveredAt", "createdAt") `);
    }
}
