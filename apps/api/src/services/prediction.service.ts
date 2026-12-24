import type { PredictionDto, SubmitPredictionInput } from '@krikbuzz/shared';
import { Prisma } from '@prisma/client';
import {
  fromPrismaBucket,
  isPredictionWindowOpen,
  toPrismaBucket,
} from '../engine/predictions.js';
import { prisma } from '../lib/prisma.js';
import { AppError } from '../middleware/errorHandler.js';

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

type PrismaPredictionBucket = 'ZERO_TO_FIVE' | 'SIX_TO_TEN' | 'ELEVEN_PLUS';

export async function submitPrediction(
  userId: string,
  matchId: string,
  input: SubmitPredictionInput,
): Promise<PredictionDto> {
  try {
    const created = await prisma.$transaction(async (tx) => {
      const match = await tx.match.findUnique({
        where: { id: matchId },
        include: { innings: true },
      });

      if (!match) {
        throw new AppError(404, 'MATCH_NOT_FOUND', 'Match not found');
      }

      const activeInnings = match.innings.find((i) => i.inningsNumber === input.innings);
      if (!activeInnings) {
        throw new AppError(400, 'INVALID_INNINGS', 'Requested innings does not exist');
      }

      const window = isPredictionWindowOpen({
        matchStatus: match.status,
        currentInnings: match.currentInnings,
        requestedInnings: input.innings,
        requestedOver: input.over,
        legalBalls: activeInnings.legalBalls,
        oversLimit: match.oversLimit,
        isInningsCompleted: activeInnings.isCompleted,
      });

      if (!window.open) {
        throw new AppError(409, 'PREDICTION_LOCKED', window.reason ?? 'Prediction window is locked');
      }

      return tx.prediction.create({
        data: {
          userId,
          matchId,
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

export async function getMatchPredictionsForUser(
  userId: string,
  matchId: string,
): Promise<PredictionDto[]> {
  const rows = await prisma.prediction.findMany({
    where: { userId, matchId },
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
