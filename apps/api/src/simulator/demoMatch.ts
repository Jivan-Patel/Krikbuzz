import { generateDefaultSquad } from '../engine/squads.js';
import { prisma } from '../lib/prisma.js';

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
    await tx.ball.deleteMany({ where: { matchId: DEMO_MATCH_ID } });
    await tx.prediction.deleteMany({ where: { matchId: DEMO_MATCH_ID } });
    await tx.innings.deleteMany({ where: { matchId: DEMO_MATCH_ID } });
    await tx.matchPlayer.deleteMany({ where: { matchId: DEMO_MATCH_ID } });
    await tx.aiCommentary.deleteMany({ where: { matchId: DEMO_MATCH_ID } });
    await tx.aiSummary.deleteMany({ where: { matchId: DEMO_MATCH_ID } });

    await tx.match.update({
      where: { id: DEMO_MATCH_ID },
      data: {
        status: 'live',
        currentInnings: 1,
        nextSeq: 1,
        winner: null,
        resultText: null,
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
