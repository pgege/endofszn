-- AlterTable
ALTER TABLE "msg_delivery" ADD COLUMN     "test_mode" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "msg_domain" ADD COLUMN     "retire_at" TIMESTAMP(3);
