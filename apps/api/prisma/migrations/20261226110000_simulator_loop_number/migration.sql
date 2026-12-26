-- AlterTable
ALTER TABLE "matches" ADD COLUMN "current_loop" INTEGER NOT NULL DEFAULT 1;

-- AlterTable
ALTER TABLE "innings" ADD COLUMN "loop_number" INTEGER NOT NULL DEFAULT 1;

-- DropIndex
DROP INDEX "innings_match_id_innings_number_key";

-- CreateIndex
CREATE UNIQUE INDEX "innings_match_id_loop_number_innings_number_key" ON "innings"("match_id", "loop_number", "innings_number");

-- AlterTable
ALTER TABLE "balls" ADD COLUMN "loop_number" INTEGER NOT NULL DEFAULT 1;

-- CreateIndex
CREATE INDEX "balls_match_id_loop_number_seq_idx" ON "balls"("match_id", "loop_number", "seq");

-- AlterTable
ALTER TABLE "predictions" ADD COLUMN "loop_number" INTEGER NOT NULL DEFAULT 1;

-- DropIndex
DROP INDEX "predictions_user_id_match_id_innings_number_over_key";

-- DropIndex
DROP INDEX "predictions_match_id_innings_number_over_status_idx";

-- CreateIndex
CREATE UNIQUE INDEX "predictions_user_id_match_id_loop_number_innings_number_over_key" ON "predictions"("user_id", "match_id", "loop_number", "innings_number", "over");

-- CreateIndex
CREATE INDEX "predictions_match_id_loop_number_innings_number_over_status_idx" ON "predictions"("match_id", "loop_number", "innings_number", "over", "status");

-- AlterTable
ALTER TABLE "ai_summaries" ADD COLUMN "loop_number" INTEGER NOT NULL DEFAULT 1;

-- DropIndex
DROP INDEX "ai_summaries_match_id_summary_type_innings_number_key";

-- CreateIndex
CREATE UNIQUE INDEX "ai_summaries_match_id_loop_number_summary_type_innings_number_key" ON "ai_summaries"("match_id", "loop_number", "summary_type", "innings_number");
