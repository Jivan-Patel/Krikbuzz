-- AlterTable
ALTER TABLE "matches" ADD COLUMN     "bbb_available" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "match_date" TIMESTAMP(3),
ADD COLUMN     "status_note" TEXT,
ADD COLUMN     "toss_choice" TEXT,
ADD COLUMN     "toss_winner" TEXT;

-- CreateTable
CREATE TABLE "match_correction_logs" (
    "id" TEXT NOT NULL,
    "match_id" TEXT NOT NULL,
    "innings_number" INTEGER NOT NULL,
    "previous_runs" INTEGER NOT NULL,
    "previous_wickets" INTEGER NOT NULL,
    "previous_balls" INTEGER NOT NULL,
    "new_runs" INTEGER NOT NULL,
    "new_wickets" INTEGER NOT NULL,
    "new_balls" INTEGER NOT NULL,
    "reason" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "match_correction_logs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "provider_configs" (
    "id" TEXT NOT NULL,
    "source" "MatchSource" NOT NULL,
    "auto_sync_enabled" BOOLEAN NOT NULL DEFAULT true,
    "last_discovery_at" TIMESTAMP(3),
    "last_error" TEXT,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "provider_configs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "match_correction_logs_match_id_created_at_idx" ON "match_correction_logs"("match_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "provider_configs_source_key" ON "provider_configs"("source");

-- AddForeignKey
ALTER TABLE "match_correction_logs" ADD CONSTRAINT "match_correction_logs_match_id_fkey" FOREIGN KEY ("match_id") REFERENCES "matches"("id") ON DELETE CASCADE ON UPDATE CASCADE;
