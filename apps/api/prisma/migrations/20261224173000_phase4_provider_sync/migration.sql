-- AlterTable
ALTER TABLE "matches" ADD COLUMN     "last_sync_attempt_at" TIMESTAMP(3),
ADD COLUMN     "last_synced_at" TIMESTAMP(3),
ADD COLUMN     "sync_cursor" TEXT,
ADD COLUMN     "sync_enabled" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "sync_error" TEXT;

-- CreateTable
CREATE TABLE "provider_quotas" (
    "id" TEXT NOT NULL,
    "source" "MatchSource" NOT NULL,
    "date_key" TEXT NOT NULL,
    "request_count" INTEGER NOT NULL DEFAULT 0,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "provider_quotas_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "provider_quotas_source_date_key_key" ON "provider_quotas"("source", "date_key");
