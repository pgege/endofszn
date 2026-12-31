import { MigrationInterface, QueryRunner } from 'typeorm';

/** Commerce's outbox for the messaging service: events written with the change, delivered afterwards with retries. */
export class MessagingOutbox1798655154677 implements MigrationInterface {
    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(
            `CREATE TABLE "messaging_outbox" ("createdAt" TIMESTAMP NOT NULL DEFAULT now(), "updatedAt" TIMESTAMP NOT NULL DEFAULT now(), "eventId" character varying(200) NOT NULL, "type" character varying(64) NOT NULL, "envelope" text NOT NULL, "deliveredAt" TIMESTAMP, "attempts" integer NOT NULL DEFAULT '0', "lastError" character varying(500), "id" SERIAL NOT NULL, CONSTRAINT "PK_ba7747c53d9db6bf73936cc85e9" PRIMARY KEY ("id"))`,
        );
        await queryRunner.query(`CREATE UNIQUE INDEX "IDX_6568cc071edff3b40caaf22db6" ON "messaging_outbox" ("eventId") `);
        await queryRunner.query(`CREATE INDEX "IDX_84f9d32fac898147a346d2ef23" ON "messaging_outbox" ("deliveredAt", "createdAt") `);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`DROP INDEX "public"."IDX_84f9d32fac898147a346d2ef23"`);
        await queryRunner.query(`DROP INDEX "public"."IDX_6568cc071edff3b40caaf22db6"`);
        await queryRunner.query(`DROP TABLE "messaging_outbox"`);
    }
}
