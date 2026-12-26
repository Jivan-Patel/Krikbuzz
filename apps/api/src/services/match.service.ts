import type {
  BallEventDto,
  BatterStatDto,
  BowlerStatDto,
  CreateMatchInput,
  ExternalIngestInput,
  InningsDetailDto,
  InningsSummaryDto,
  MatchDetailDto,
  MatchSource,
  MatchStatus,
  MatchSummaryDto,
} from '@krikbuzz/shared';
import {
  calculateRunRate,
  calculateStrikeRate,
  computeDeliveryOutcome,
  formatOvers,
  type DeliveryInput,
} from '../engine/scoring.js';
import { generateDefaultSquad } from '../engine/squads.js';
import { fromPrismaBucket, getBucketForRuns, scorePrediction } from '../engine/predictions.js';
import { enqueueBallCommentary, enqueueSummary } from '../ai/aiWorker.js';
import { broadcastBallEvent, broadcastWsMessage } from '../lib/broadcast.js';
import { prisma } from '../lib/prisma.js';
import { AppError } from '../middleware/errorHandler.js';

function mapBallToDto(ball: {
  id: string;
  matchId: string;
  inningsId: string;
  seq: number;
  over: number;
  ballInOver: number;
  batter: string;
  nonStriker: string | null;
  bowler: string;
  runs: number;
  extraRuns: number;
  totalRuns: number;
  extraType: BallEventDto['extraType'];
  isWicket: boolean;
  wicketType: BallEventDto['wicketType'];
  dismissedPlayer: string | null;
  isLegal: boolean;
  commentary: string | null;
  createdAt: Date;
}): BallEventDto {
  return {
    id: ball.id,
    matchId: ball.matchId,
    inningsId: ball.inningsId,
    seq: ball.seq,
    over: ball.over,
    ballInOver: ball.ballInOver,
    batter: ball.batter,
    nonStriker: ball.nonStriker,
    bowler: ball.bowler,
    runs: ball.runs,
    extraRuns: ball.extraRuns,
    totalRuns: ball.totalRuns,
    extraType: ball.extraType,
    isWicket: ball.isWicket,
    wicketType: ball.wicketType,
    dismissedPlayer: ball.dismissedPlayer,
    isLegal: ball.isLegal,
    commentary: ball.commentary,
    createdAt: ball.createdAt.toISOString(),
  };
}

export async function createMatch(input: CreateMatchInput): Promise<MatchDetailDto> {
  const title = input.title?.trim() || `${input.teamA} vs ${input.teamB}`;
  const squadA = generateDefaultSquad(input.teamA);
  const squadB = generateDefaultSquad(input.teamB);
  const openingBowler = squadB.find((p) => p.canBowl)?.name ?? squadB[squadB.length - 1]!.name;

  const created = await prisma.$transaction(async (tx) => {
    const match = await tx.match.create({
      data: {
        title,
        teamA: input.teamA,
        teamB: input.teamB,
        status: 'upcoming',
        source: input.source,
        tournament: input.tournament ?? null,
        venue: input.venue ?? null,
        oversLimit: input.oversLimit,
        maxWickets: input.maxWickets,
        currentInnings: 1,
        nextSeq: 1,
        simStatus: 'idle',
        simIntervalMs: input.simIntervalMs,
      },
    });

    await tx.matchPlayer.createMany({
      data: [
        ...squadA.map((p) => ({
          matchId: match.id,
          team: input.teamA,
          name: p.name,
          battingOrder: p.battingOrder,
          canBowl: p.canBowl,
        })),
        ...squadB.map((p) => ({
          matchId: match.id,
          team: input.teamB,
          name: p.name,
          battingOrder: p.battingOrder,
          canBowl: p.canBowl,
        })),
      ],
    });

    await tx.innings.create({
      data: {
        matchId: match.id,
        inningsNumber: 1,
        battingTeam: input.teamA,
        bowlingTeam: input.teamB,
        strikerName: squadA[0]!.name,
        nonStrikerName: squadA[1]!.name,
        bowlerName: openingBowler,
      },
    });

    return match;
  });

  return getMatchDetail(created.id);
}

export async function listMatches(filters?: {
  status?: MatchStatus;
  source?: MatchSource;
  page?: number;
  limit?: number;
}): Promise<MatchSummaryDto[]> {
  const page = filters?.page ?? 1;
  const limit = filters?.limit ?? 20;
  const matches = await prisma.match.findMany({
    where: {
      ...(filters?.status ? { status: filters.status } : {}),
      ...(filters?.source ? { source: filters.source } : {}),
    },
    include: {
      innings: {
        orderBy: { inningsNumber: 'asc' },
      },
    },
    orderBy: [{ createdAt: 'desc' }],
    skip: (page - 1) * limit,
    take: limit,
  });

  return matches.map((m) => ({
    id: m.id,
    title: m.title,
    teamA: m.teamA,
    teamB: m.teamB,
    status: m.status,
    source: m.source,
    tournament: m.tournament,
    venue: m.venue,
    oversLimit: m.oversLimit,
    maxWickets: m.maxWickets,
    currentInnings: m.currentInnings,
    winner: m.winner,
    resultText: m.resultText,
    simStatus: m.simStatus,
    simIntervalMs: m.simIntervalMs,
    syncEnabled: m.syncEnabled,
    lastSyncedAt: m.lastSyncedAt ? m.lastSyncedAt.toISOString() : null,
    syncError: m.syncError,
    statusNote: m.statusNote,
    tossWinner: m.tossWinner,
    tossChoice: m.tossChoice,
    matchDate: m.matchDate ? m.matchDate.toISOString() : null,
    bbbAvailable: m.bbbAvailable,
    innings: m.innings
      .filter((inn) => inn.loopNumber === m.currentLoop)
      .map(
        (inn): InningsSummaryDto => ({
          inningsNumber: inn.inningsNumber,
          battingTeam: inn.battingTeam,
          bowlingTeam: inn.bowlingTeam,
          runs: inn.runs,
          wickets: inn.wickets,
          overs: formatOvers(inn.legalBalls),
          runRate: calculateRunRate(inn.runs, inn.legalBalls),
          isCompleted: inn.isCompleted,
          targetRuns: inn.targetRuns,
        }),
      ),
  }));
}

export async function getMatchDetail(matchId: string): Promise<MatchDetailDto> {
  const match = await prisma.match.findUnique({
    where: { id: matchId },
    include: {
      innings: { orderBy: { inningsNumber: 'asc' } },
      players: { orderBy: { battingOrder: 'asc' } },
    },
  });

  if (!match) {
    throw new AppError(404, 'MATCH_NOT_FOUND', 'Match not found');
  }

  const currentLoopInnings = match.innings.filter((inn) => inn.loopNumber === match.currentLoop);
  const recentBalls = await prisma.ball.findMany({
    where: { matchId, loopNumber: match.currentLoop },
    orderBy: { seq: 'desc' },
    take: 30,
  });

  const inningsDtos: InningsDetailDto[] = currentLoopInnings.map((inn) => {
    const battingPlayers = match.players.filter((p) => p.team === inn.battingTeam);
    const bowlingPlayers = match.players.filter(
      (p) => p.team === inn.bowlingTeam && (p.bowlingBalls > 0 || p.name === inn.bowlerName),
    );

    const battingCard: BatterStatDto[] = battingPlayers
      .filter(
        (p) =>
          p.ballsFaced > 0 ||
          p.isOut ||
          p.name === inn.strikerName ||
          p.name === inn.nonStrikerName,
      )
      .map((p) => ({
        name: p.name,
        team: p.team,
        battingOrder: p.battingOrder,
        runs: p.runs,
        ballsFaced: p.ballsFaced,
        fours: p.fours,
        sixes: p.sixes,
        isOut: p.isOut,
        dismissalText: p.dismissalText,
        strikeRate: calculateStrikeRate(p.runs, p.ballsFaced),
      }));

    const bowlingCard: BowlerStatDto[] = bowlingPlayers.map((p) => ({
      name: p.name,
      team: p.team,
      overs: formatOvers(p.bowlingBalls),
      runsConceded: p.runsConceded,
      wicketsTaken: p.wicketsTaken,
      economy: calculateRunRate(p.runsConceded, p.bowlingBalls),
    }));

    return {
      id: inn.id,
      inningsNumber: inn.inningsNumber,
      battingTeam: inn.battingTeam,
      bowlingTeam: inn.bowlingTeam,
      runs: inn.runs,
      wickets: inn.wickets,
      overs: formatOvers(inn.legalBalls),
      runRate: calculateRunRate(inn.runs, inn.legalBalls),
      isCompleted: inn.isCompleted,
      targetRuns: inn.targetRuns,
      extrasTotal: inn.extrasTotal,
      wides: inn.wides,
      noBalls: inn.noBalls,
      byes: inn.byes,
      legByes: inn.legByes,
      strikerName: inn.strikerName,
      nonStrikerName: inn.nonStrikerName,
      bowlerName: inn.bowlerName,
      battingCard,
      bowlingCard,
    };
  });

  return {
    id: match.id,
    title: match.title,
    teamA: match.teamA,
    teamB: match.teamB,
    status: match.status,
    source: match.source,
    tournament: match.tournament,
    venue: match.venue,
    oversLimit: match.oversLimit,
    maxWickets: match.maxWickets,
    currentInnings: match.currentInnings,
    winner: match.winner,
    resultText: match.resultText,
    simStatus: match.simStatus,
    simIntervalMs: match.simIntervalMs,
    syncEnabled: match.syncEnabled,
    lastSyncedAt: match.lastSyncedAt ? match.lastSyncedAt.toISOString() : null,
    syncError: match.syncError,
    statusNote: match.statusNote,
    tossWinner: match.tossWinner,
    tossChoice: match.tossChoice,
    matchDate: match.matchDate ? match.matchDate.toISOString() : null,
    bbbAvailable: match.bbbAvailable,
    innings: inningsDtos,
    recentBalls: recentBalls.slice().reverse().map(mapBallToDto),
  };
}

export async function getBallsSince(
  matchId: string,
  since: number,
  limit: number,
): Promise<BallEventDto[]> {
  const matchExists = await prisma.match.findUnique({
    where: { id: matchId },
    select: { id: true },
  });
  if (!matchExists) {
    throw new AppError(404, 'MATCH_NOT_FOUND', 'Match not found');
  }

  const balls = await prisma.ball.findMany({
    where: {
      matchId,
      seq: { gt: since },
    },
    orderBy: { seq: 'asc' },
    take: limit,
  });

  return balls.map(mapBallToDto);
}

export async function recordDelivery(
  matchId: string,
  input: DeliveryInput,
): Promise<{ ball: BallEventDto; match: MatchDetailDto; deduplicated?: boolean }> {
  const txResult = await prisma.$transaction(async (tx) => {
    // Row-level lock ensures monotonic nextSeq even across concurrent writers
    await tx.$executeRaw`SELECT id FROM matches WHERE id = ${matchId} FOR UPDATE`;

    if (input.externalEventId) {
      const existingBall = await tx.ball.findUnique({
        where: {
          matchId_externalEventId: {
            matchId,
            externalEventId: input.externalEventId,
          },
        },
      });
      if (existingBall) {
        return { ball: existingBall, deduplicated: true };
      }
    }

    const match = await tx.match.findUnique({
      where: { id: matchId },
      include: {
        innings: { orderBy: { inningsNumber: 'asc' } },
        players: { orderBy: { battingOrder: 'asc' } },
      },
    });

    if (!match) {
      throw new AppError(404, 'MATCH_NOT_FOUND', 'Match not found');
    }
    if (match.status !== 'live') {
      throw new AppError(409, 'MATCH_NOT_LIVE', 'Cannot record delivery when match is not live');
    }

    const innings = match.innings.find(
      (i) => i.loopNumber === match.currentLoop && i.inningsNumber === match.currentInnings,
    );
    if (!innings || innings.isCompleted) {
      throw new AppError(409, 'INNINGS_COMPLETED', 'Current innings is already completed');
    }
    if (!innings.strikerName || !innings.nonStrikerName || !innings.bowlerName) {
      throw new AppError(409, 'INVALID_INNINGS_STATE', 'Missing active striker, non-striker, or bowler');
    }

    const battingSquad = match.players.filter((p) => p.team === innings.battingTeam);
    const bowlingSquad = match.players.filter((p) => p.team === innings.bowlingTeam && p.canBowl);

    const nextBatter = battingSquad.find(
      (p) => !p.isOut && p.name !== innings.strikerName && p.name !== innings.nonStrikerName,
    );

    const outcome = computeDeliveryOutcome(
      {
        inningsNumber: innings.inningsNumber,
        battingTeam: innings.battingTeam,
        bowlingTeam: innings.bowlingTeam,
        runs: innings.runs,
        wickets: innings.wickets,
        legalBalls: innings.legalBalls,
        extrasTotal: innings.extrasTotal,
        wides: innings.wides,
        noBalls: innings.noBalls,
        byes: innings.byes,
        legByes: innings.legByes,
        targetRuns: innings.targetRuns,
        oversLimit: match.oversLimit,
        maxWickets: match.maxWickets,
        strikerName: innings.strikerName,
        nonStrikerName: innings.nonStrikerName,
        bowlerName: innings.bowlerName,
        nextBatterName: nextBatter?.name ?? null,
      },
      input,
    );

    // Pick next bowler when over completes (and innings continues)
    let nextBowlerName = innings.bowlerName;
    if (outcome.overCompleted && !outcome.inningsCompleted && bowlingSquad.length > 1) {
      const currentIdx = bowlingSquad.findIndex((p) => p.name === innings.bowlerName);
      nextBowlerName = bowlingSquad[(currentIdx + 1) % bowlingSquad.length]!.name;
    }

    const ball = await tx.ball.create({
      data: {
        matchId: match.id,
        inningsId: innings.id,
        loopNumber: match.currentLoop,
        seq: match.nextSeq,
        over: outcome.over,
        ballInOver: outcome.ballInOver,
        batter: innings.strikerName,
        nonStriker: innings.nonStrikerName,
        bowler: innings.bowlerName,
        runs: outcome.batRuns,
        extraRuns: outcome.extraRuns,
        totalRuns: outcome.totalRuns,
        extraType: outcome.extraType,
        isWicket: outcome.isWicket,
        wicketType: outcome.wicketType,
        dismissedPlayer: outcome.dismissedPlayer,
        isLegal: outcome.isLegal,
        commentary: input.commentary ?? null,
        externalEventId: input.externalEventId ?? null,
        ...(input.rawPayload !== undefined
          ? { rawPayload: input.rawPayload as object }
          : {}),
      },
    });

    // Update striker stats
    await tx.matchPlayer.update({
      where: {
        matchId_team_name: {
          matchId: match.id,
          team: innings.battingTeam,
          name: innings.strikerName,
        },
      },
      data: {
        runs: { increment: outcome.batRuns },
        ballsFaced: { increment: outcome.batterBallFaced ? 1 : 0 },
        fours: { increment: outcome.batRuns === 4 ? 1 : 0 },
        sixes: { increment: outcome.batRuns === 6 ? 1 : 0 },
      },
    });

    if (outcome.isWicket && outcome.dismissedPlayer && outcome.dismissalText) {
      await tx.matchPlayer.update({
        where: {
          matchId_team_name: {
            matchId: match.id,
            team: innings.battingTeam,
            name: outcome.dismissedPlayer,
          },
        },
        data: {
          isOut: true,
          dismissalText: outcome.dismissalText,
        },
      });
    }

    // Update bowler stats
    await tx.matchPlayer.update({
      where: {
        matchId_team_name: {
          matchId: match.id,
          team: innings.bowlingTeam,
          name: innings.bowlerName,
        },
      },
      data: {
        bowlingBalls: { increment: outcome.bowlerBallCredited ? 1 : 0 },
        runsConceded: { increment: outcome.bowlerRunsConceded },
        wicketsTaken: { increment: outcome.bowlerWicketCredited ? 1 : 0 },
      },
    });

    // Update current innings
    await tx.innings.update({
      where: { id: innings.id },
      data: {
        runs: outcome.newRuns,
        wickets: outcome.newWickets,
        legalBalls: outcome.newLegalBalls,
        extrasTotal: outcome.newExtrasTotal,
        wides: outcome.newWides,
        noBalls: outcome.newNoBalls,
        byes: outcome.newByes,
        legByes: outcome.newLegByes,
        strikerName: outcome.nextStrikerName,
        nonStrikerName: outcome.nextNonStrikerName,
        bowlerName: nextBowlerName,
        isCompleted: outcome.inningsCompleted,
      },
    });

    // Handle innings 1 -> innings 2 transition
    if (outcome.inningsCompleted && innings.inningsNumber === 1) {
      const secondBattingTeam = innings.bowlingTeam;
      const secondBowlingTeam = innings.battingTeam;
      const secondBatters = match.players.filter((p) => p.team === secondBattingTeam);
      const secondBowlers = match.players.filter(
        (p) => p.team === secondBowlingTeam && p.canBowl,
      );

      await tx.innings.create({
        data: {
          matchId: match.id,
          loopNumber: match.currentLoop,
          inningsNumber: 2,
          battingTeam: secondBattingTeam,
          bowlingTeam: secondBowlingTeam,
          targetRuns: outcome.newRuns + 1,
          strikerName: secondBatters[0]?.name ?? null,
          nonStrikerName: secondBatters[1]?.name ?? null,
          bowlerName: secondBowlers[0]?.name ?? null,
        },
      });
    }

    await tx.match.update({
      where: { id: match.id },
      data: {
        nextSeq: { increment: 1 },
        currentInnings:
          outcome.inningsCompleted && innings.inningsNumber === 1 ? 2 : match.currentInnings,
        ...(outcome.matchCompleted
          ? {
            status: 'completed',
            simStatus: 'completed',
            winner: outcome.winner,
            resultText: outcome.resultText,
          }
          : {}),
      },
    });

    let evaluatedOver: {
      inningsNumber: number;
      over: number;
      actualRuns: number;
    } | null = null;

    if (outcome.overCompleted) {
      const overAgg = await tx.ball.aggregate({
        where: {
          matchId: match.id,
          inningsId: innings.id,
          loopNumber: match.currentLoop,
          over: outcome.over,
        },
        _sum: { totalRuns: true },
      });
      const actualRuns = overAgg._sum.totalRuns ?? 0;

      const pendingPredictions = await tx.prediction.findMany({
        where: {
          matchId: match.id,
          loopNumber: match.currentLoop,
          inningsNumber: innings.inningsNumber,
          over: outcome.over,
          status: 'pending',
        },
      });

      const now = new Date();
      for (const pred of pendingPredictions) {
        const score = scorePrediction(fromPrismaBucket(pred.bucket), actualRuns);
        await tx.prediction.update({
          where: { id: pred.id },
          data: {
            status: 'evaluated',
            actualRuns,
            pointsAwarded: score.pointsAwarded,
            isExact: score.isExact,
            evaluatedAt: now,
          },
        });

        await tx.matchLeaderboardEntry.upsert({
          where: {
            matchId_userId: { matchId: match.id, userId: pred.userId },
          },
          create: {
            matchId: match.id,
            userId: pred.userId,
            totalPoints: score.pointsAwarded,
            totalPredictions: 1,
            exactCount: score.isExact ? 1 : 0,
            adjacentCount: score.isAdjacent ? 1 : 0,
          },
          update: {
            totalPoints: { increment: score.pointsAwarded },
            totalPredictions: { increment: 1 },
            exactCount: { increment: score.isExact ? 1 : 0 },
            adjacentCount: { increment: score.isAdjacent ? 1 : 0 },
          },
        });

        await tx.globalLeaderboardEntry.upsert({
          where: { userId: pred.userId },
          create: {
            userId: pred.userId,
            totalPoints: score.pointsAwarded,
            totalPredictions: 1,
            exactCount: score.isExact ? 1 : 0,
            adjacentCount: score.isAdjacent ? 1 : 0,
          },
          update: {
            totalPoints: { increment: score.pointsAwarded },
            totalPredictions: { increment: 1 },
            exactCount: { increment: score.isExact ? 1 : 0 },
            adjacentCount: { increment: score.isAdjacent ? 1 : 0 },
          },
        });
      }

      evaluatedOver = {
        inningsNumber: innings.inningsNumber,
        over: outcome.over,
        actualRuns,
      };
    }

    // Void any remaining pending predictions for incomplete/unplayed overs if innings ended early
    if (outcome.inningsCompleted) {
      await tx.prediction.updateMany({
        where: {
          matchId: match.id,
          loopNumber: match.currentLoop,
          inningsNumber: innings.inningsNumber,
          status: 'pending',
        },
        data: {
          status: 'void',
          evaluatedAt: new Date(),
        },
      });
    }

    return { ball, deduplicated: false, evaluatedOver };
  });

  const updatedMatch = await getMatchDetail(matchId);
  const ballDto = mapBallToDto(txResult.ball);
  if (!txResult.deduplicated) {
    // Persist-first guarantee: broadcast & enqueue AI only after transaction commits
    void broadcastBallEvent(ballDto, updatedMatch);
    enqueueBallCommentary(matchId, ballDto.seq);
    if (txResult.evaluatedOver) {
      void broadcastWsMessage({
        type: 'over_completed',
        matchId,
        inningsNumber: txResult.evaluatedOver.inningsNumber,
        over: txResult.evaluatedOver.over,
        actualRuns: txResult.evaluatedOver.actualRuns,
        actualBucket: getBucketForRuns(txResult.evaluatedOver.actualRuns),
      });
      void broadcastWsMessage({
        type: 'leaderboard_updated',
        matchId,
        inningsNumber: txResult.evaluatedOver.inningsNumber,
        over: txResult.evaluatedOver.over,
      });
    }
    const currentInn = updatedMatch.innings.find((i) => i.id === ballDto.inningsId);
    if (updatedMatch.status === 'completed') {
      enqueueSummary(matchId, 'match', null);
    } else if (currentInn?.isCompleted) {
      enqueueSummary(matchId, 'innings', currentInn.inningsNumber);
    }
  }
  return {
    ball: ballDto,
    match: updatedMatch,
    deduplicated: txResult.deduplicated,
  };
}

export async function toggleMatchSync(
  matchId: string,
  syncEnabled?: boolean,
): Promise<MatchDetailDto> {
  const match = await prisma.match.findUnique({
    where: { id: matchId },
    select: { id: true, source: true, syncEnabled: true },
  });
  if (!match) {
    throw new AppError(404, 'MATCH_NOT_FOUND', 'Match not found');
  }
  if (match.source === 'SIMULATOR') {
    throw new AppError(400, 'SIMULATOR_NO_SYNC', 'Simulator matches do not use external sync');
  }

  await prisma.match.update({
    where: { id: matchId },
    data: {
      syncEnabled: syncEnabled ?? !match.syncEnabled,
      syncError: null,
    },
  });

  return getMatchDetail(matchId);
}

export async function ingestExternalMatch(input: ExternalIngestInput): Promise<{
  match: MatchDetailDto;
  ingestedCount: number;
  deduplicatedCount: number;
}> {
  if (input.source === 'SIMULATOR') {
    throw new AppError(400, 'INVALID_SOURCE', 'External ingest cannot use SIMULATOR source');
  }

  const existing = await prisma.match.findUnique({
    where: {
      source_externalId: {
        source: input.source,
        externalId: input.externalId,
      },
    },
  });

  let matchId: string;
  if (!existing) {
    const squadA = generateDefaultSquad(input.teamA);
    const squadB = generateDefaultSquad(input.teamB);
    const openingBowler = squadB.find((p) => p.canBowl)?.name ?? squadB[squadB.length - 1]!.name;

    const created = await prisma.$transaction(async (tx) => {
      const m = await tx.match.create({
        data: {
          title: input.title,
          teamA: input.teamA,
          teamB: input.teamB,
          status: input.status,
          source: input.source,
          externalId: input.externalId,
          statusNote: input.statusNote ?? null,
          tournament: input.tournament ?? null,
          venue: input.venue ?? null,
          tossWinner: input.tossWinner ?? null,
          tossChoice: input.tossChoice ?? null,
          matchDate: input.matchDate ? new Date(input.matchDate) : null,
          resultText: input.resultText ?? null,
          bbbAvailable: input.bbbAvailable ?? false,
          oversLimit: input.oversLimit,
          syncEnabled: input.status === 'live',
          lastSyncedAt: new Date(),
          lastSyncAttemptAt: new Date(),
        },
      });

      await tx.matchPlayer.createMany({
        data: [
          ...squadA.map((p) => ({
            matchId: m.id,
            team: input.teamA,
            name: p.name,
            battingOrder: p.battingOrder,
            canBowl: p.canBowl,
          })),
          ...squadB.map((p) => ({
            matchId: m.id,
            team: input.teamB,
            name: p.name,
            battingOrder: p.battingOrder,
            canBowl: p.canBowl,
          })),
        ],
      });

      await tx.innings.create({
        data: {
          matchId: m.id,
          inningsNumber: 1,
          battingTeam: input.teamA,
          bowlingTeam: input.teamB,
          strikerName: squadA[0]!.name,
          nonStrikerName: squadA[1]!.name,
          bowlerName: openingBowler,
        },
      });

      return m;
    });
    matchId = created.id;
  } else {
    matchId = existing.id;
    await prisma.match.update({
      where: { id: matchId },
      data: {
        title: input.title,
        status: existing.status === 'completed' ? 'completed' : input.status,
        statusNote: input.statusNote ?? existing.statusNote,
        venue: input.venue ?? existing.venue,
        tossWinner: input.tossWinner ?? existing.tossWinner,
        tossChoice: input.tossChoice ?? existing.tossChoice,
        resultText: input.resultText ?? existing.resultText,
        bbbAvailable: input.bbbAvailable ?? existing.bbbAvailable,
        lastSyncedAt: new Date(),
        lastSyncAttemptAt: new Date(),
        syncError: null,
        ...(input.syncCursor !== undefined ? { syncCursor: input.syncCursor } : {}),
      },
    });
  }

  // Apply authoritative innings snapshots & real player scorecards (when deliveries aren't replaying them)
  if (input.inningsSnapshots.length > 0 && input.deliveries.length === 0) {
    await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT id FROM matches WHERE id = ${matchId} FOR UPDATE`;

      for (const snap of input.inningsSnapshots) {
        const prevInn = await tx.innings.findUnique({
          where: {
            matchId_loopNumber_inningsNumber: {
              matchId,
              loopNumber: 1,
              inningsNumber: snap.inningsNumber,
            },
          },
        });

        if (
          prevInn &&
          (snap.runs < prevInn.runs ||
            snap.wickets < prevInn.wickets ||
            snap.legalBalls < prevInn.legalBalls)
        ) {
          await tx.matchCorrectionLog.create({
            data: {
              matchId,
              inningsNumber: snap.inningsNumber,
              previousRuns: prevInn.runs,
              previousWickets: prevInn.wickets,
              previousBalls: prevInn.legalBalls,
              newRuns: snap.runs,
              newWickets: snap.wickets,
              newBalls: snap.legalBalls,
              reason: 'Provider score/wicket/over revision',
            },
          });
        }

        await tx.innings.upsert({
          where: {
            matchId_loopNumber_inningsNumber: {
              matchId,
              loopNumber: 1,
              inningsNumber: snap.inningsNumber,
            },
          },
          create: {
            matchId,
            loopNumber: 1,
            inningsNumber: snap.inningsNumber,
            battingTeam: snap.battingTeam,
            bowlingTeam: snap.bowlingTeam,
            runs: snap.runs,
            wickets: snap.wickets,
            legalBalls: snap.legalBalls,
            isCompleted: snap.isCompleted,
          },
          update: {
            battingTeam: snap.battingTeam,
            bowlingTeam: snap.bowlingTeam,
            runs: snap.runs,
            wickets: snap.wickets,
            legalBalls: snap.legalBalls,
            isCompleted: snap.isCompleted,
          },
        });

        if (snap.battingCard) {
          for (let i = 0; i < snap.battingCard.length; i++) {
            const b = snap.battingCard[i]!;
            await tx.matchPlayer.upsert({
              where: {
                matchId_team_name: { matchId, team: snap.battingTeam, name: b.name },
              },
              create: {
                matchId,
                team: snap.battingTeam,
                name: b.name,
                battingOrder: i + 1,
                runs: b.runs,
                ballsFaced: b.ballsFaced,
                fours: b.fours,
                sixes: b.sixes,
                isOut: b.isOut,
                dismissalText: b.dismissalText ?? null,
              },
              update: {
                runs: b.runs,
                ballsFaced: b.ballsFaced,
                fours: b.fours,
                sixes: b.sixes,
                isOut: b.isOut,
                dismissalText: b.dismissalText ?? null,
              },
            });
          }
        }

        if (snap.bowlingCard) {
          for (let i = 0; i < snap.bowlingCard.length; i++) {
            const bw = snap.bowlingCard[i]!;
            await tx.matchPlayer.upsert({
              where: {
                matchId_team_name: { matchId, team: snap.bowlingTeam, name: bw.name },
              },
              create: {
                matchId,
                team: snap.bowlingTeam,
                name: bw.name,
                battingOrder: 100 + i,
                canBowl: true,
                bowlingBalls: bw.bowlingBalls,
                runsConceded: bw.runsConceded,
                wicketsTaken: bw.wicketsTaken,
              },
              update: {
                canBowl: true,
                bowlingBalls: bw.bowlingBalls,
                runsConceded: bw.runsConceded,
                wicketsTaken: bw.wicketsTaken,
              },
            });
          }
        }
      }

      await tx.match.update({
        where: { id: matchId },
        data: {
          currentInnings: input.inningsSnapshots[input.inningsSnapshots.length - 1]!.inningsNumber,
        },
      });
    });

    void broadcastWsMessage({
      type: 'match_updated',
      matchId,
      status: existing?.status === 'completed' ? 'completed' : input.status,
    });
  }

  // Sort deliveries in cricket chronological order to handle out-of-order provider arrays
  const sorted = input.deliveries.slice().sort((a, b) => {
    if (a.inningsNumber !== b.inningsNumber) return a.inningsNumber - b.inningsNumber;
    if (a.over !== b.over) return a.over - b.over;
    return a.ballInOver - b.ballInOver;
  });

  let ingestedCount = 0;
  let deduplicatedCount = 0;

  for (const d of sorted) {
    const res = await recordDelivery(matchId, {
      runs: d.runs,
      extraRuns: d.extraRuns,
      extraType: d.extraType ?? null,
      isWicket: d.isWicket,
      wicketType: d.wicketType ?? null,
      dismissedPlayer: d.dismissedPlayer ?? null,
      commentary: d.commentary ?? null,
      externalEventId: d.externalEventId,
      rawPayload: d.rawPayload,
    });
    if (res.deduplicated) {
      deduplicatedCount++;
    } else {
      ingestedCount++;
    }
  }

  const detail = await getMatchDetail(matchId);
  return { match: detail, ingestedCount, deduplicatedCount };
}
