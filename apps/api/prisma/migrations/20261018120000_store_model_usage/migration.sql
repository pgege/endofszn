-- CreateTable
CREATE TABLE "StoreModelUsage" (
    "store" TEXT NOT NULL,
    "month" DATE NOT NULL,
    "audience" TEXT NOT NULL,
    "inputTokens" BIGINT NOT NULL DEFAULT 0,
    "outputTokens" BIGINT NOT NULL DEFAULT 0,
    "costMicros" BIGINT NOT NULL DEFAULT 0,
    "runs" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "StoreModelUsage_pkey" PRIMARY KEY ("store","month","audience")
);
