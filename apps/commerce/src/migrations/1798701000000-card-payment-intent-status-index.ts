import { MigrationInterface, QueryRunner } from 'typeorm';

/** The (status, updatedAt) index served the 5-minute reconciliation, which was removed. */
export class CardPaymentIntentStatusIndex1798701000000 implements MigrationInterface {
  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `DROP INDEX "public"."IDX_1d2482b8660811a030d1ff84a5"`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE INDEX "IDX_1d2482b8660811a030d1ff84a5" ON "card_payment_intent" ("status", "updatedAt") `,
    );
  }
}
