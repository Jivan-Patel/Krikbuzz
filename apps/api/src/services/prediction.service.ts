import type { PredictionDto, SubmitPredictionInput } from '@krikbuzz/shared';
import { Prisma } from '@prisma/client';
import {
  fromPrismaBucket,
  isPredictionWindowOpen,
  toPrismaBucket,
} from '../engine/predictions.js';
import { prisma } from '../lib/prisma.js';
import { AppError } from '../middleware/errorHandler.js';

type PrismaPredictionBucket = 'ZERO_TO_FIVE' | 'SIX_TO_TEN' | 'ELEVEN_PLUS';

function mapPredictionToDto(p: {
  id: string;
  userId: string;
  matchId: string;
  inningsNumber: number;
  over: number;
  bucket: PrismaPredictionBucket;
  status: 'pending' | 'evaluated' | 'void';
  actualRuns: number | null;
  pointsAwarded: number;
  isExact: boolean;
  createdAt: Date;
  evaluatedAt: Date | null;
  match?: { title: string };
}): PredictionDto {
  return {
    id: p.id,
    userId: p.userId,
    matchId: p.matchId,
    ...(p.match ? { matchTitle: p.match.title } : {}),
    inningsNumber: p.inningsNumber,
    over: p.over,
    bucket: fromPrismaBucket(p.bucket),
    status: p.status,
    actualRuns: p.actualRuns,
    pointsAwarded: p.pointsAwarded,
    isExact: p.isExact,
    createdAt: p.createdAt.toISOString(),
    evaluatedAt: p.evaluatedAt ? p.evaluatedAt.toISOString() : null,
  };
}

export async function submitPrediction(
  userId: string,
  matchId: string,
  input: SubmitPredictionInput,
): Promise<PredictionDto> {
  try {
    const created = await prisma.$transaction(async (tx) => {
      // Serialize against concurrent recordDelivery on the first ball of an over
      await tx.$executeRaw`SELECT id FROM matches WHERE id = ${matchId} FOR UPDATE`;

      const match = await tx.match.findUnique({
        where: { id: matchId },
        include: { innings: true },
      });

      if (!match) {
        throw new AppError(404, 'MATCH_NOT_FOUND', 'Match not found');
      }

      const activeInnings = match.innings.find(
        (i) => i.loopNumber === match.currentLoop && i.inningsNumber === input.innings,
      );
      if (!activeInnings) {
        throw new AppError(400, 'INVALID_INNINGS', 'Requested innings does not exist');
      }

      const currentOver = Math.floor(activeInnings.legalBalls / 6);
      const firstDeliveryOfCurrentOver = await tx.ball.findFirst({
        where: {
          matchId,
          inningsId: activeInnings.id,
          loopNumber: match.currentLoop,
          over: currentOver,
        },
        select: { id: true },
      });

      const window = isPredictionWindowOpen({
        matchStatus: match.status,
        currentInnings: match.currentInnings,
        requestedInnings: input.innings,
        requestedOver: input.over,
        legalBalls: activeInnings.legalBalls,
        oversLimit: match.oversLimit,
        isInningsCompleted: activeInnings.isCompleted,
        currentOverHasDeliveries: Boolean(firstDeliveryOfCurrentOver),
      });

      if (!window.open) {
        throw new AppError(409, 'PREDICTION_LOCKED', window.reason ?? 'Prediction window is locked');
      }

      return tx.prediction.create({
        data: {
          userId,
          matchId,
          loopNumber: match.currentLoop,
          inningsNumber: input.innings,
          over: input.over,
          bucket: toPrismaBucket(input.bucket),
        },
      });
    });

    return mapPredictionToDto(created);
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
      throw new AppError(
        409,
        'PREDICTION_EXISTS',
        'You have already submitted a prediction for this over',
      );
    }
    throw err;
  }
}

export async function scoreCompletedOver(
  matchId: string,
  loopNumber: number,
  inningsNumber: number,
  over: number,
): Promise<{ actualRuns: number; scoredCount: number }> {
  // Single PostgreSQL CTE statement executes atomically without Prisma's 5s interactive tx timeout
  const rows = await prisma.$queryRaw<Array<{ actual_runs: number; scored_count: number }>>`
    WITH over_runs AS (
      SELECT COALESCE(SUM(b.total_runs), 0)::int AS actual_runs
      FROM balls b
      INNER JOIN innings i ON i.id = b.innings_id
      WHERE b.match_id = ${matchId}
        AND b.loop_number = ${loopNumber}
        AND i.innings_number = ${inningsNumber}
        AND b.over = ${over}
    ),
    scored AS (
      UPDATE predictions p
      SET
        status = 'evaluated'::"PredictionStatus",
        actual_runs = r.actual_runs,
        points_awarded = CASE
          WHEN ABS(
            (CASE p.bucket::text WHEN '0-5' THEN 0 WHEN '6-10' THEN 1 ELSE 2 END) -
            (CASE WHEN r.actual_runs <= 5 THEN 0 WHEN r.actual_runs <= 10 THEN 1 ELSE 2 END)
          ) = 0 THEN 10
          WHEN ABS(
            (CASE p.bucket::text WHEN '0-5' THEN 0 WHEN '6-10' THEN 1 ELSE 2 END) -
            (CASE WHEN r.actual_runs <= 5 THEN 0 WHEN r.actual_runs <= 10 THEN 1 ELSE 2 END)
          ) = 1 THEN 3
          ELSE 0
        END,
        is_exact = (
          (CASE p.bucket::text WHEN '0-5' THEN 0 WHEN '6-10' THEN 1 ELSE 2 END) =
          (CASE WHEN r.actual_runs <= 5 THEN 0 WHEN r.actual_runs <= 10 THEN 1 ELSE 2 END)
        ),
        evaluated_at = NOW()
      FROM over_runs r
      WHERE p.match_id = ${matchId}
        AND p.loop_number = ${loopNumber}
        AND p.innings_number = ${inningsNumber}
        AND p.over = ${over}
        AND p.status = 'pending'::"PredictionStatus"
      RETURNING p.user_id, p.points_awarded, p.is_exact
    ),
    agg AS (
      SELECT
        user_id,
        SUM(points_awarded)::int AS total_points,
        COUNT(*)::int AS total_predictions,
        SUM(CASE WHEN is_exact THEN 1 ELSE 0 END)::int AS exact_count,
        SUM(CASE WHEN points_awarded = 3 THEN 1 ELSE 0 END)::int AS adjacent_count
      FROM scored
      GROUP BY user_id
    ),
    match_lb AS (
      INSERT INTO match_leaderboard_entries (
        id, match_id, user_id, total_points, total_predictions, exact_count, adjacent_count, updated_at
      )
      SELECT
        gen_random_uuid()::text,
        ${matchId},
        a.user_id,
        a.total_points,
        a.total_predictions,
        a.exact_count,
        a.adjacent_count,
        NOW()
      FROM agg a
      ON CONFLICT (match_id, user_id) DO UPDATE SET
        total_points = match_leaderboard_entries.total_points + EXCLUDED.total_points,
        total_predictions = match_leaderboard_entries.total_predictions + EXCLUDED.total_predictions,
        exact_count = match_leaderboard_entries.exact_count + EXCLUDED.exact_count,
        adjacent_count = match_leaderboard_entries.adjacent_count + EXCLUDED.adjacent_count,
        updated_at = NOW()
    ),
    global_lb AS (
      INSERT INTO global_leaderboard_entries (
        id, user_id, total_points, total_predictions, exact_count, adjacent_count, updated_at
      )
      SELECT
        gen_random_uuid()::text,
        a.user_id,
        a.total_points,
        a.total_predictions,
        a.exact_count,
        a.adjacent_count,
        NOW()
      FROM agg a
      ON CONFLICT (user_id) DO UPDATE SET
        total_points = global_leaderboard_entries.total_points + EXCLUDED.total_points,
        total_predictions = global_leaderboard_entries.total_predictions + EXCLUDED.total_predictions,
        exact_count = global_leaderboard_entries.exact_count + EXCLUDED.exact_count,
        adjacent_count = global_leaderboard_entries.adjacent_count + EXCLUDED.adjacent_count,
        updated_at = NOW()
    )
    SELECT
      (SELECT actual_runs FROM over_runs) AS actual_runs,
      (SELECT COUNT(*)::int FROM scored) AS scored_count
  `;

  const row = rows[0];
  return {
    actualRuns: row?.actual_runs ?? 0,
    scoredCount: row?.scored_count ?? 0,
  };
}

export async function voidCompletedInningsPredictions(
  matchId: string,
  loopNumber: number,
  inningsNumber: number,
): Promise<number> {
  const result = await prisma.prediction.updateMany({
    where: {
      matchId,
      loopNumber,
      inningsNumber,
      status: 'pending',
    },
    data: {
      status: 'void',
      evaluatedAt: new Date(),
    },
  });
  return result.count;
}

export async function recoverPendingCompletedOvers(): Promise<{
  oversScored: number;
  inningsVoided: number;
}> {
  const completedPendingOvers = await prisma.$queryRaw<
    Array<{ match_id: string; loop_number: number; innings_number: number; over: number }>
  >`
    SELECT DISTINCT p.match_id, p.loop_number, p.innings_number, p.over
    FROM predictions p
    INNER JOIN innings i
      ON i.match_id = p.match_id
     AND i.loop_number = p.loop_number
     AND i.innings_number = p.innings_number
    INNER JOIN balls b
      ON b.innings_id = i.id
     AND b.over = p.over
     AND b.is_legal = true
    WHERE p.status = 'pending'::"PredictionStatus"
    GROUP BY p.match_id, p.loop_number, p.innings_number, p.over
    HAVING COUNT(b.id) >= 6
  `;

  let oversScored = 0;
  for (const row of completedPendingOvers) {
    const res = await scoreCompletedOver(
      row.match_id,
      row.loop_number,
      row.innings_number,
      row.over,
    );
    if (res.scoredCount > 0) oversScored++;
  }

  const completedInningsRows = await prisma.$queryRaw<
    Array<{ match_id: string; loop_number: number; innings_number: number }>
  >`
    SELECT DISTINCT p.match_id, p.loop_number, p.innings_number
    FROM predictions p
    INNER JOIN innings i
      ON i.match_id = p.match_id
     AND i.loop_number = p.loop_number
     AND i.innings_number = p.innings_number
    WHERE p.status = 'pending'::"PredictionStatus"
      AND i.is_completed = true
  `;

  let inningsVoided = 0;
  for (const row of completedInningsRows) {
    const voided = await voidCompletedInningsPredictions(
      row.match_id,
      row.loop_number,
      row.innings_number,
    );
    if (voided > 0) inningsVoided++;
  }

  return { oversScored, inningsVoided };
}

export async function getMatchPredictionsForUser(
  userId: string,
  matchId: string,
): Promise<PredictionDto[]> {
  const match = await prisma.match.findUnique({
    where: { id: matchId },
    select: { currentLoop: true },
  });
  const rows = await prisma.prediction.findMany({
    where: { userId, matchId, loopNumber: match?.currentLoop ?? 1 },
    orderBy: [{ inningsNumber: 'desc' }, { over: 'desc' }],
  });

  return rows.map(mapPredictionToDto);
}

export async function getGlobalPredictionsForUser(
  userId: string,
  page: number,
  limit: number,
): Promise<{ predictions: PredictionDto[]; page: number; total: number }> {
  const skip = (page - 1) * limit;
  const [rows, total] = await Promise.all([
    prisma.prediction.findMany({
      where: { userId },
      include: { match: { select: { title: true } } },
      orderBy: { createdAt: 'desc' },
      skip,
      take: limit,
    }),
    prisma.prediction.count({ where: { userId } }),
  ]);

  return {
    predictions: rows.map(mapPredictionToDto),
    page,
    total,
  };
}
