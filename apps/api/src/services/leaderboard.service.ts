import type { LeaderboardEntryDto, LeaderboardResponse } from '@krikbuzz/shared';
import { prisma } from '../lib/prisma.js';
import { AppError } from '../middleware/errorHandler.js';

function computeAccuracy(totalPoints: number, totalPredictions: number): number {
  if (totalPredictions <= 0) return 0;
  return Math.min(100, Math.round((totalPoints / (totalPredictions * 10)) * 100));
}

export async function getMatchLeaderboard(
  matchId: string,
  page: number,
  limit: number,
  currentUserId?: string,
): Promise<LeaderboardResponse> {
  const matchExists = await prisma.match.findUnique({
    where: { id: matchId },
    select: { id: true },
  });
  if (!matchExists) {
    throw new AppError(404, 'MATCH_NOT_FOUND', 'Match not found');
  }

  const skip = (page - 1) * limit;
  const [rows, total] = await Promise.all([
    prisma.matchLeaderboardEntry.findMany({
      where: { matchId },
      include: { user: { select: { name: true } } },
      orderBy: [{ totalPoints: 'desc' }, { exactCount: 'desc' }, { updatedAt: 'asc' }],
      skip,
      take: limit,
    }),
    prisma.matchLeaderboardEntry.count({ where: { matchId } }),
  ]);

  const entries: LeaderboardEntryDto[] = rows.map((row, idx) => ({
    rank: skip + idx + 1,
    userId: row.userId,
    name: row.user.name,
    totalPoints: row.totalPoints,
    totalPredictions: row.totalPredictions,
    exactCount: row.exactCount,
    adjacentCount: row.adjacentCount,
    accuracy: computeAccuracy(row.totalPoints, row.totalPredictions),
  }));

  let currentUserEntry: LeaderboardEntryDto | null = null;
  if (currentUserId) {
    const userRow = await prisma.matchLeaderboardEntry.findUnique({
      where: { matchId_userId: { matchId, userId: currentUserId } },
      include: { user: { select: { name: true } } },
    });
    if (userRow) {
      const higherCount = await prisma.matchLeaderboardEntry.count({
        where: {
          matchId,
          OR: [
            { totalPoints: { gt: userRow.totalPoints } },
            { totalPoints: userRow.totalPoints, exactCount: { gt: userRow.exactCount } },
          ],
        },
      });
      currentUserEntry = {
        rank: higherCount + 1,
        userId: userRow.userId,
        name: userRow.user.name,
        totalPoints: userRow.totalPoints,
        totalPredictions: userRow.totalPredictions,
        exactCount: userRow.exactCount,
        adjacentCount: userRow.adjacentCount,
        accuracy: computeAccuracy(userRow.totalPoints, userRow.totalPredictions),
      };
    }
  }

  return { entries, page, limit, total, currentUserEntry };
}

export async function getGlobalLeaderboard(
  page: number,
  limit: number,
  currentUserId?: string,
): Promise<LeaderboardResponse> {
  const skip = (page - 1) * limit;
  const [rows, total] = await Promise.all([
    prisma.globalLeaderboardEntry.findMany({
      include: { user: { select: { name: true } } },
      orderBy: [{ totalPoints: 'desc' }, { exactCount: 'desc' }, { updatedAt: 'asc' }],
      skip,
      take: limit,
    }),
    prisma.globalLeaderboardEntry.count(),
  ]);

  const entries: LeaderboardEntryDto[] = rows.map((row, idx) => ({
    rank: skip + idx + 1,
    userId: row.userId,
    name: row.user.name,
    totalPoints: row.totalPoints,
    totalPredictions: row.totalPredictions,
    exactCount: row.exactCount,
    adjacentCount: row.adjacentCount,
    accuracy: computeAccuracy(row.totalPoints, row.totalPredictions),
  }));

  let currentUserEntry: LeaderboardEntryDto | null = null;
  if (currentUserId) {
    const userRow = await prisma.globalLeaderboardEntry.findUnique({
      where: { userId: currentUserId },
      include: { user: { select: { name: true } } },
    });
    if (userRow) {
      const higherCount = await prisma.globalLeaderboardEntry.count({
        where: {
          OR: [
            { totalPoints: { gt: userRow.totalPoints } },
            { totalPoints: userRow.totalPoints, exactCount: { gt: userRow.exactCount } },
          ],
        },
      });
      currentUserEntry = {
        rank: higherCount + 1,
        userId: userRow.userId,
        name: userRow.user.name,
        totalPoints: userRow.totalPoints,
        totalPredictions: userRow.totalPredictions,
        exactCount: userRow.exactCount,
        adjacentCount: userRow.adjacentCount,
        accuracy: computeAccuracy(userRow.totalPoints, userRow.totalPredictions),
      };
    }
  }

  return { entries, page, limit, total, currentUserEntry };
}
