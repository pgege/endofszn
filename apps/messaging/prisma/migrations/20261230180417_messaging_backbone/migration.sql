-- CreateTable
CREATE TABLE "msg_event" (
    "id" TEXT NOT NULL,
    "store" TEXT,
    "type" TEXT NOT NULL,
    "actor" JSONB NOT NULL,
    "subject" JSONB,
    "payload" JSONB NOT NULL,
    "occurred_at" TIMESTAMP(3) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "msg_event_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "msg_rule" (
    "id" TEXT NOT NULL,
    "store" TEXT NOT NULL,
    "built_in_key" TEXT,
    "name" TEXT NOT NULL,
    "event_type" TEXT NOT NULL,
    "recipients" JSONB NOT NULL,
    "channels" TEXT[],
    "frequency" TEXT NOT NULL,
    "template" TEXT NOT NULL,
    "sender" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL,
    "can_disable" BOOLEAN NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "msg_rule_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "msg_preference" (
    "store" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "event_type" TEXT NOT NULL,
    "in_app" BOOLEAN NOT NULL,
    "email" BOOLEAN NOT NULL,
    "frequency" TEXT NOT NULL,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "msg_preference_pkey" PRIMARY KEY ("store","user_id","event_type")
);

-- CreateTable
CREATE TABLE "msg_quiet_hours" (
    "store" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "start" TEXT NOT NULL,
    "end" TEXT NOT NULL,
    "time_zone" TEXT NOT NULL,

    CONSTRAINT "msg_quiet_hours_pkey" PRIMARY KEY ("store","user_id")
);

-- CreateTable
CREATE TABLE "msg_inbox_item" (
    "id" TEXT NOT NULL,
    "store" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "event_id" TEXT NOT NULL,
    "event_type" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "link" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "read_at" TIMESTAMP(3),
    "archived_at" TIMESTAMP(3),

    CONSTRAINT "msg_inbox_item_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "msg_delivery" (
    "id" TEXT NOT NULL,
    "store" TEXT,
    "event_id" TEXT,
    "rule_id" TEXT,
    "digest_key" TEXT,
    "recipient" TEXT NOT NULL,
    "recipient_user_id" TEXT,
    "template" TEXT NOT NULL,
    "subject" TEXT NOT NULL DEFAULT '',
    "sender" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "provider_message_id" TEXT,
    "error" TEXT,
    "send_after" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "sent_at" TIMESTAMP(3),
    "delivered_at" TIMESTAMP(3),
    "opened_at" TIMESTAMP(3),
    "clicked_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "msg_delivery_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "msg_digest_item" (
    "id" TEXT NOT NULL,
    "store" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "frequency" TEXT NOT NULL,
    "event_id" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "link" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "digest_key" TEXT,

    CONSTRAINT "msg_digest_item_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "msg_suppression" (
    "store" TEXT NOT NULL,
    "address" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "msg_suppression_pkey" PRIMARY KEY ("store","address")
);

-- CreateTable
CREATE TABLE "msg_domain" (
    "id" TEXT NOT NULL,
    "store" TEXT,
    "name" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "records" JSONB NOT NULL DEFAULT '[]',
    "verified_at" TIMESTAMP(3),
    "last_checked_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "msg_domain_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "msg_sender" (
    "store" TEXT NOT NULL,
    "from_name" TEXT NOT NULL,
    "local_part" TEXT NOT NULL DEFAULT 'hello',
    "reply_to" TEXT,
    "domain_id" TEXT,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "msg_sender_pkey" PRIMARY KEY ("store")
);

-- CreateTable
CREATE TABLE "msg_limits" (
    "store" TEXT NOT NULL,
    "daily_campaign_cap" INTEGER NOT NULL DEFAULT 500,
    "warmup_stage" INTEGER NOT NULL DEFAULT 1,
    "campaigns_paused" BOOLEAN NOT NULL DEFAULT false,
    "paused_reason" TEXT,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "msg_limits_pkey" PRIMARY KEY ("store")
);

-- CreateTable
CREATE TABLE "msg_tenant" (
    "store" TEXT NOT NULL,
    "subaccount" TEXT,

    CONSTRAINT "msg_tenant_pkey" PRIMARY KEY ("store")
);

-- CreateTable
CREATE TABLE "msg_platform_settings" (
    "id" INTEGER NOT NULL DEFAULT 1,
    "business_address" TEXT,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "msg_platform_settings_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "msg_event_store_created_at_idx" ON "msg_event"("store", "created_at");

-- CreateIndex
CREATE INDEX "msg_event_created_at_idx" ON "msg_event"("created_at");

-- CreateIndex
CREATE INDEX "msg_rule_store_event_type_idx" ON "msg_rule"("store", "event_type");

-- CreateIndex
CREATE UNIQUE INDEX "msg_rule_store_built_in_key_key" ON "msg_rule"("store", "built_in_key");

-- CreateIndex
CREATE INDEX "msg_inbox_item_store_user_id_archived_at_created_at_idx" ON "msg_inbox_item"("store", "user_id", "archived_at", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "msg_inbox_item_event_id_user_id_key" ON "msg_inbox_item"("event_id", "user_id");

-- CreateIndex
CREATE INDEX "msg_delivery_store_created_at_idx" ON "msg_delivery"("store", "created_at");

-- CreateIndex
CREATE INDEX "msg_delivery_provider_message_id_idx" ON "msg_delivery"("provider_message_id");

-- CreateIndex
CREATE INDEX "msg_delivery_status_send_after_idx" ON "msg_delivery"("status", "send_after");

-- CreateIndex
CREATE UNIQUE INDEX "msg_delivery_event_id_rule_id_recipient_key" ON "msg_delivery"("event_id", "rule_id", "recipient");

-- CreateIndex
CREATE UNIQUE INDEX "msg_delivery_digest_key_recipient_key" ON "msg_delivery"("digest_key", "recipient");

-- CreateIndex
CREATE INDEX "msg_digest_item_frequency_digest_key_idx" ON "msg_digest_item"("frequency", "digest_key");

-- CreateIndex
CREATE UNIQUE INDEX "msg_digest_item_event_id_user_id_key" ON "msg_digest_item"("event_id", "user_id");

-- CreateIndex
CREATE UNIQUE INDEX "msg_domain_name_key" ON "msg_domain"("name");

-- CreateIndex
CREATE INDEX "msg_domain_store_idx" ON "msg_domain"("store");

-- AddForeignKey
ALTER TABLE "msg_delivery" ADD CONSTRAINT "msg_delivery_event_id_fkey" FOREIGN KEY ("event_id") REFERENCES "msg_event"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "msg_delivery" ADD CONSTRAINT "msg_delivery_rule_id_fkey" FOREIGN KEY ("rule_id") REFERENCES "msg_rule"("id") ON DELETE SET NULL ON UPDATE CASCADE;
