-- CreateEnum
CREATE TYPE "ExtraType" AS ENUM ('wide', 'no_ball', 'bye', 'leg_bye');

-- CreateEnum
CREATE TYPE "WicketType" AS ENUM ('bowled', 'caught', 'lbw', 'run_out', 'stumped', 'hit_wicket');

-- CreateEnum
CREATE TYPE "SimStatus" AS ENUM ('idle', 'running', 'paused', 'completed');

-- AlterTable
ALTER TABLE "balls" ADD COLUMN     "dismissed_player" TEXT,
ADD COLUMN     "external_event_id" TEXT,
ADD COLUMN     "non_striker" TEXT,
ADD COLUMN     "total_runs" INTEGER NOT NULL DEFAULT 0,
DROP COLUMN "extra_type",
ADD COLUMN     "extra_type" "ExtraType",
DROP COLUMN "wicket_type",
ADD COLUMN     "wicket_type" "WicketType";

-- AlterTable
ALTER TABLE "innings" ADD COLUMN     "bowler_name" TEXT,
ADD COLUMN     "byes" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "extras_total" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "leg_byes" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "no_balls" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "non_striker_name" TEXT,
ADD COLUMN     "striker_name" TEXT,
ADD COLUMN     "target_runs" INTEGER,
ADD COLUMN     "wides" INTEGER NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "matches" ADD COLUMN     "current_innings" INTEGER NOT NULL DEFAULT 1,
ADD COLUMN     "max_wickets" INTEGER NOT NULL DEFAULT 10,
ADD COLUMN     "next_seq" INTEGER NOT NULL DEFAULT 1,
ADD COLUMN     "overs_limit" INTEGER NOT NULL DEFAULT 20,
ADD COLUMN     "result_text" TEXT,
ADD COLUMN     "sim_interval_ms" INTEGER NOT NULL DEFAULT 3000,
ADD COLUMN     "sim_status" "SimStatus" NOT NULL DEFAULT 'idle',
ADD COLUMN     "winner" TEXT;

-- CreateTable
CREATE TABLE "match_players" (
    "id" TEXT NOT NULL,
    "match_id" TEXT NOT NULL,
    "team" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "batting_order" INTEGER NOT NULL,
    "can_bowl" BOOLEAN NOT NULL DEFAULT false,
    "runs" INTEGER NOT NULL DEFAULT 0,
    "balls_faced" INTEGER NOT NULL DEFAULT 0,
    "fours" INTEGER NOT NULL DEFAULT 0,
    "sixes" INTEGER NOT NULL DEFAULT 0,
    "is_out" BOOLEAN NOT NULL DEFAULT false,
    "dismissal_text" TEXT,
    "bowling_balls" INTEGER NOT NULL DEFAULT 0,
    "runs_conceded" INTEGER NOT NULL DEFAULT 0,
    "wickets_taken" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "match_players_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "match_players_match_id_team_batting_order_idx" ON "match_players"("match_id", "team", "batting_order");

-- CreateIndex
CREATE UNIQUE INDEX "match_players_match_id_team_name_key" ON "match_players"("match_id", "team", "name");

-- CreateIndex
CREATE UNIQUE INDEX "balls_match_id_external_event_id_key" ON "balls"("match_id", "external_event_id");

-- AddForeignKey
ALTER TABLE "match_players" ADD CONSTRAINT "match_players_match_id_fkey" FOREIGN KEY ("match_id") REFERENCES "matches"("id") ON DELETE CASCADE ON UPDATE CASCADE;
