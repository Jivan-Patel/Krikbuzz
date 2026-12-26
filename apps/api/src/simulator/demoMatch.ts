import { generateDefaultSquad } from '../engine/squads.js';
import { broadcastWsMessage } from '../lib/broadcast.js';
import { prisma } from '../lib/prisma.js';
import { clearAskCache } from '../services/ai.service.js';

export const DEMO_MATCH_ID = 'demo';

export async function ensureDemoMatch(): Promise<void> {
  const existing = await prisma.match.findUnique({
    where: { id: DEMO_MATCH_ID },
    select: { id: true, status: true },
  });

  if (existing) {
    if (existing.status === 'completed') {
      await resetDemoMatch();
    } else if (existing.status === 'upcoming') {
      await prisma.match.update({
        where: { id: DEMO_MATCH_ID },
        data: { status: 'live', simStatus: 'running', simIntervalMs: 3000 },
      });
    }
    return;
  }

  const teamA = 'India';
  const teamB = 'Australia';
  const squadA = generateDefaultSquad(teamA);
  const squadB = generateDefaultSquad(teamB);
  const openingBowler = squadB.find((p) => p.canBowl)?.name ?? squadB[squadB.length - 1]!.name;

  await prisma.$transaction(async (tx) => {
    await tx.match.create({
      data: {
        id: DEMO_MATCH_ID,
        title: 'India vs Australia (Live Demo)',
        teamA,
        teamB,
        status: 'live',
        source: 'SIMULATOR',
        tournament: 'Krikbuzz Always-Live Demo',
        venue: 'Krikbuzz Virtual Stadium',
        oversLimit: 5,
        maxWickets: 10,
        currentLoop: 1,
        currentInnings: 1,
        nextSeq: 1,
        simStatus: 'running',
        simIntervalMs: 3000,
      },
    });

    await tx.matchPlayer.createMany({
      data: [
        ...squadA.map((p) => ({
          matchId: DEMO_MATCH_ID,
          team: teamA,
          name: p.name,
          battingOrder: p.battingOrder,
          canBowl: p.canBowl,
        })),
        ...squadB.map((p) => ({
          matchId: DEMO_MATCH_ID,
          team: teamB,
          name: p.name,
          battingOrder: p.battingOrder,
          canBowl: p.canBowl,
        })),
      ],
    });

    await tx.innings.create({
      data: {
        matchId: DEMO_MATCH_ID,
        loopNumber: 1,
        inningsNumber: 1,
        battingTeam: teamA,
        bowlingTeam: teamB,
        strikerName: squadA[0]!.name,
        nonStrikerName: squadA[1]!.name,
        bowlerName: openingBowler,
      },
    });
  });
}

export async function resetDemoMatch(): Promise<void> {
  const teamA = 'India';
  const teamB = 'Australia';
  const squadA = generateDefaultSquad(teamA);
  const squadB = generateDefaultSquad(teamB);
  const openingBowler = squadB.find((p) => p.canBowl)?.name ?? squadB[squadB.length - 1]!.name;

  await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT id FROM matches WHERE id = ${DEMO_MATCH_ID} FOR UPDATE`;

    // Keep previous loop innings, balls, predictions, and AI records intact;
    // advance currentLoop while keeping nextSeq strictly monotonic.
    const updated = await tx.match.update({
      where: { id: DEMO_MATCH_ID },
      data: {
        status: 'live',
        currentLoop: { increment: 1 },
        currentInnings: 1,
        winner: null,
        resultText: null,
        simStatus: 'running',
        simIntervalMs: 3000,
      },
      select: { currentLoop: true },
    });

    await tx.matchPlayer.deleteMany({ where: { matchId: DEMO_MATCH_ID } });
    await tx.matchPlayer.createMany({
      data: [
        ...squadA.map((p) => ({
          matchId: DEMO_MATCH_ID,
          team: teamA,
          name: p.name,
          battingOrder: p.battingOrder,
          canBowl: p.canBowl,
        })),
        ...squadB.map((p) => ({
          matchId: DEMO_MATCH_ID,
          team: teamB,
          name: p.name,
          battingOrder: p.battingOrder,
          canBowl: p.canBowl,
        })),
      ],
    });

    await tx.innings.create({
      data: {
        matchId: DEMO_MATCH_ID,
        loopNumber: updated.currentLoop,
        inningsNumber: 1,
        battingTeam: teamA,
        bowlingTeam: teamB,
        strikerName: squadA[0]!.name,
        nonStrikerName: squadA[1]!.name,
        bowlerName: openingBowler,
      },
    });
  });

  clearAskCache();
  await broadcastWsMessage({
    type: 'match_updated',
    matchId: DEMO_MATCH_ID,
    status: 'live',
  });
}
