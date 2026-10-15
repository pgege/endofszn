-- CreateTable
CREATE TABLE "AssistantUsage" (
    "owner" TEXT NOT NULL,
    "day" DATE NOT NULL,
    "count" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "AssistantUsage_pkey" PRIMARY KEY ("owner","day")
);
