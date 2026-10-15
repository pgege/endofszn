import {MigrationInterface, QueryRunner} from "typeorm";

export class StoreActivity1792043335232 implements MigrationInterface {

   public async up(queryRunner: QueryRunner): Promise<any> {
        await queryRunner.query(`CREATE TABLE "store_audit_event" ("createdAt" TIMESTAMP NOT NULL DEFAULT now(), "updatedAt" TIMESTAMP NOT NULL DEFAULT now(), "channelId" integer NOT NULL, "source" character varying(16) NOT NULL, "actorUserId" integer, "actorName" character varying, "assistant" character varying(32), "approvalId" integer, "approvalScope" character varying(8), "approvalLabel" character varying, "approvalExpiresAt" TIMESTAMP, "action" character varying(32) NOT NULL, "entity" character varying(64) NOT NULL, "entityId" character varying, "summary" text NOT NULL, "changes" text, "requestId" character varying(128), "runId" character varying(128), "toolCallId" character varying(128), "id" SERIAL NOT NULL, CONSTRAINT "PK_07fe77c7295bcb83b2f98f76fb1" PRIMARY KEY ("id"))`, undefined);
        await queryRunner.query(`CREATE INDEX "IDX_affa482bca06739e7b8bf3895f" ON "store_audit_event" ("channelId", "createdAt") `, undefined);
        await queryRunner.query(`CREATE FUNCTION "store_audit_event_append_only"() RETURNS trigger LANGUAGE plpgsql AS $$
            BEGIN
                IF TG_OP = 'DELETE' AND OLD."createdAt" < now() - interval '365 days' THEN
                    RETURN OLD;
                END IF;
                RAISE EXCEPTION 'store_audit_event is append-only';
            END
        $$`, undefined);
        await queryRunner.query(`CREATE TRIGGER "store_audit_event_append_only" BEFORE UPDATE OR DELETE ON "store_audit_event" FOR EACH ROW EXECUTE FUNCTION "store_audit_event_append_only"()`, undefined);
   }

   public async down(queryRunner: QueryRunner): Promise<any> {
        await queryRunner.query(`DROP TRIGGER "store_audit_event_append_only" ON "store_audit_event"`, undefined);
        await queryRunner.query(`DROP FUNCTION "store_audit_event_append_only"()`, undefined);
        await queryRunner.query(`DROP INDEX "public"."IDX_affa482bca06739e7b8bf3895f"`, undefined);
        await queryRunner.query(`DROP TABLE "store_audit_event"`, undefined);
   }

}
