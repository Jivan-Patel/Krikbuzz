import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { WsBallEvent, WsServerMessage } from '@krikbuzz/shared';
import dotenv from 'dotenv';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(__dirname, '../../../.env') });

const devDbUrl = process.env.DATABASE_URL;
const testDbUrl = process.env.TEST_DATABASE_URL;

if (!testDbUrl) {
  throw new Error('TEST_DATABASE_URL must be set to run realtime integration tests.');
}
if (devDbUrl && testDbUrl === devDbUrl) {
  throw new Error('TEST_DATABASE_URL must not match DATABASE_URL (development database).');
}

process.env.NODE_ENV = 'test';
process.env.DATABASE_URL = testDbUrl;
process.env.INTERNAL_API_SECRET =
  process.env.INTERNAL_API_SECRET ?? 'krikbuzz-internal-dev-secret';

const { createRealtimeServer } = await import('../src/server.js');
const { prisma } = await import('../src/lib/prisma.js');
const { env } = await import('../src/config/env.js');

let server: ReturnType<typeof createRealtimeServer>;
let baseHttpUrl = '';
let baseWsUrl = '';

function connectClient(query: string): Promise<{ ws: WebSocket; messages: WsServerMessage[] }> {
  return new Promise((resolve, reject) => {
    const messages: WsServerMessage[] = [];
    const ws = new WebSocket(`${baseWsUrl}/ws?${query}`);
    ws.on('message', (raw) => {
      messages.push(JSON.parse(raw.toString()) as WsServerMessage);
    });
    ws.on('open', () => resolve({ ws, messages }));
    ws.on('error', reject);
  });
}

async function waitFor(predicate: () => boolean, timeoutMs = 2000): Promise<void> {
  const start = Date.now();
  while (!predicate()) {
    if (Date.now() - start > timeoutMs) {
      throw new Error('Timed out waiting for condition');
    }
    await new Promise((r) => setTimeout(r, 15));
  }
}

beforeAll(async () => {
  await prisma.$connect();
  server = createRealtimeServer();
  await new Promise<void>((resolve) => {
    server.httpServer.listen(0, '127.0.0.1', () => resolve());
  });
  const addr = server.httpServer.address();
  if (!addr || typeof addr === 'string') {
    throw new Error('Failed to bind realtime server');
  }
  baseHttpUrl = `http://127.0.0.1:${addr.port}`;
  baseWsUrl = `ws://127.0.0.1:${addr.port}`;
});

beforeEach(async () => {
  await prisma.ball.deleteMany({});
  await prisma.innings.deleteMany({});
  await prisma.matchPlayer.deleteMany({});
  await prisma.match.deleteMany({});
});

afterAll(async () => {
  await server.close();
  await prisma.$disconnect();
});

describe('Realtime WebSocket Server (PostgreSQL)', () => {
  it('delivers live broadcasts under 1 second and recovers missed balls via ?since=<seq>', async () => {
    const match = await prisma.match.create({
      data: {
        title: 'India vs Australia',
        teamA: 'India',
        teamB: 'Australia',
        status: 'live',
        source: 'SIMULATOR',
      },
    });

    const innings = await prisma.innings.create({
      data: {
        matchId: match.id,
        inningsNumber: 1,
        battingTeam: 'India',
        bowlingTeam: 'Australia',
        runs: 4,
        legalBalls: 1,
      },
    });

    await prisma.ball.create({
      data: {
        matchId: match.id,
        inningsId: innings.id,
        seq: 1,
        over: 0,
        ballInOver: 1,
        batter: 'IND Opener 1',
        bowler: 'AUS Bowler 8',
        runs: 4,
        totalRuns: 4,
        commentary: 'First ball four',
      },
    });

    const { ws: client1, messages: msgs1 } = await connectClient(`matchId=${match.id}&since=0`);
    await waitFor(() => msgs1.some((m) => m.type === 'sync_complete'));

    expect(msgs1[0]?.type).toBe('ball');
    expect((msgs1[0] as WsBallEvent).seq).toBe(1);

    // Broadcast seq 2 and verify < 1000ms delivery
    const liveEvent: WsBallEvent = {
      type: 'ball',
      matchId: match.id,
      seq: 2,
      inningsNumber: 1,
      ball: {
        id: 'b2',
        matchId: match.id,
        inningsId: innings.id,
        seq: 2,
        over: 0,
        ballInOver: 2,
        batter: 'IND Opener 1',
        nonStriker: 'IND Opener 2',
        bowler: 'AUS Bowler 8',
        runs: 6,
        extraRuns: 0,
        totalRuns: 6,
        extraType: null,
        isWicket: false,
        wicketType: null,
        dismissedPlayer: null,
        isLegal: true,
        commentary: 'SIX!',
        createdAt: new Date().toISOString(),
      },
      scoreboard: {
        status: 'live',
        currentInnings: 1,
        runs: 10,
        wickets: 0,
        overs: '0.2',
        runRate: 30,
        targetRuns: null,
        strikerName: 'IND Opener 1',
        nonStrikerName: 'IND Opener 2',
        bowlerName: 'AUS Bowler 8',
        resultText: null,
      },
    };

    const t0 = performance.now();
    const broadcastRes = await fetch(`${baseHttpUrl}/internal/broadcast`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-internal-secret': env.INTERNAL_API_SECRET,
      },
      body: JSON.stringify(liveEvent),
    });
    expect(broadcastRes.status).toBe(200);

    await waitFor(() => msgs1.some((m) => m.type === 'ball' && m.seq === 2));
    const latencyMs = performance.now() - t0;
    expect(latencyMs).toBeLessThan(1000);

    client1.close();

    // Persist seq 2, 3, 4 while client is disconnected, then reconnect with since=2
    await prisma.ball.createMany({
      data: [
        {
          matchId: match.id,
          inningsId: innings.id,
          seq: 2,
          over: 0,
          ballInOver: 2,
          batter: 'IND Opener 1',
          bowler: 'AUS Bowler 8',
          runs: 6,
          totalRuns: 6,
        },
        {
          matchId: match.id,
          inningsId: innings.id,
          seq: 3,
          over: 0,
          ballInOver: 3,
          batter: 'IND Opener 1',
          bowler: 'AUS Bowler 8',
          runs: 1,
          totalRuns: 1,
        },
        {
          matchId: match.id,
          inningsId: innings.id,
          seq: 4,
          over: 0,
          ballInOver: 4,
          batter: 'IND Opener 2',
          bowler: 'AUS Bowler 8',
          runs: 2,
          totalRuns: 2,
        },
      ],
    });

    const { ws: client2, messages: msgs2 } = await connectClient(`matchId=${match.id}&since=2`);
    await waitFor(() => msgs2.some((m) => m.type === 'sync_complete'));

    const recoveredSeqs = msgs2
      .filter((m): m is WsBallEvent => m.type === 'ball')
      .map((m) => m.seq);
    expect(recoveredSeqs).toEqual([3, 4]);

    client2.close();
  });

  it('rejects unauthorized internal broadcast and unknown matchId', async () => {
    const unauth = await fetch(`${baseHttpUrl}/internal/broadcast`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
    });
    expect(unauth.status).toBe(401);

    await new Promise<void>((resolve) => {
      const ws = new WebSocket(`${baseWsUrl}/ws?matchId=nonexistent&since=0`);
      ws.on('close', (code) => {
        expect(code).toBe(1008);
        resolve();
      });
    });
  });

  it('marks sync_complete as truncated when more than 200 missed balls exist', async () => {
    const match = await prisma.match.create({
      data: {
        title: 'Long Match',
        teamA: 'Team A',
        teamB: 'Team B',
        status: 'live',
        source: 'SIMULATOR',
      },
    });
    const innings = await prisma.innings.create({
      data: {
        matchId: match.id,
        inningsNumber: 1,
        battingTeam: 'Team A',
        bowlingTeam: 'Team B',
      },
    });

    const bulkBalls = Array.from({ length: 205 }, (_, i) => ({
      matchId: match.id,
      inningsId: innings.id,
      seq: i + 1,
      over: Math.floor(i / 6),
      ballInOver: (i % 6) + 1,
      batter: 'Batter 1',
      bowler: 'Bowler 1',
      runs: 1,
      totalRuns: 1,
    }));
    await prisma.ball.createMany({ data: bulkBalls });

    const { ws, messages } = await connectClient(`matchId=${match.id}&since=0`);
    await waitFor(() => messages.some((m) => m.type === 'sync_complete'));

    const syncMsg = messages.find((m) => m.type === 'sync_complete');
    expect(syncMsg).toEqual({
      type: 'sync_complete',
      matchId: match.id,
      lastSeq: 200,
      truncated: true,
    });

    ws.close();
  });

  it('fans out balls to 50 concurrent clients under 1s and replays missed balls on reconnect', async () => {
    const match = await prisma.match.create({
      data: {
        title: '50-Client Fan-Out Match',
        teamA: 'India',
        teamB: 'Australia',
        status: 'live',
        source: 'SIMULATOR',
      },
    });
    const innings = await prisma.innings.create({
      data: {
        matchId: match.id,
        inningsNumber: 1,
        battingTeam: 'India',
        bowlingTeam: 'Australia',
      },
    });

    const clients = await Promise.all(
      Array.from({ length: 50 }, () => connectClient(`matchId=${match.id}&since=0`)),
    );
    await Promise.all(
      clients.map(({ messages }) => waitFor(() => messages.some((m) => m.type === 'sync_complete'))),
    );

    const makeEvent = (seq: number): WsBallEvent => ({
      type: 'ball',
      matchId: match.id,
      seq,
      inningsNumber: 1,
      ball: {
        id: `b-${seq}`,
        matchId: match.id,
        inningsId: innings.id,
        seq,
        over: 0,
        ballInOver: seq,
        batter: 'IND Opener 1',
        nonStriker: 'IND Opener 2',
        bowler: 'AUS Bowler 8',
        runs: 1,
        extraRuns: 0,
        totalRuns: 1,
        extraType: null,
        isWicket: false,
        wicketType: null,
        dismissedPlayer: null,
        isLegal: true,
        commentary: `Ball ${seq}`,
        createdAt: new Date().toISOString(),
      },
      scoreboard: {
        status: 'live',
        currentInnings: 1,
        runs: seq,
        wickets: 0,
        overs: `0.${seq}`,
        runRate: 6,
        targetRuns: null,
        strikerName: 'IND Opener 1',
        nonStrikerName: 'IND Opener 2',
        bowlerName: 'AUS Bowler 8',
        resultText: null,
      },
    });

    const t0 = performance.now();
    for (const seq of [1, 2, 3]) {
      const res = await fetch(`${baseHttpUrl}/internal/broadcast`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-internal-secret': env.INTERNAL_API_SECRET,
        },
        body: JSON.stringify(makeEvent(seq)),
      });
      expect(res.status).toBe(200);
    }

    await Promise.all(
      clients.map(({ messages }) =>
        waitFor(() => messages.filter((m) => m.type === 'ball').length === 3),
      ),
    );
    expect(performance.now() - t0).toBeLessThan(1000);

    // Disconnect 10 clients, persist seq 4 & 5, then reconnect with since=3
    for (let i = 0; i < 10; i++) {
      clients[i]!.ws.close();
    }
    await prisma.ball.createMany({
      data: [4, 5].map((seq) => ({
        matchId: match.id,
        inningsId: innings.id,
        seq,
        over: 0,
        ballInOver: seq,
        batter: 'IND Opener 1',
        bowler: 'AUS Bowler 8',
        runs: 2,
        totalRuns: 2,
      })),
    });

    const reconnected = await Promise.all(
      Array.from({ length: 10 }, () => connectClient(`matchId=${match.id}&since=3`)),
    );
    await Promise.all(
      reconnected.map(({ messages }) =>
        waitFor(() => messages.some((m) => m.type === 'sync_complete')),
      ),
    );
    for (const { ws, messages } of reconnected) {
      const seqs = messages
        .filter((m): m is WsBallEvent => m.type === 'ball')
        .map((m) => m.seq);
      expect(seqs).toEqual([4, 5]);
      ws.close();
    }
    for (let i = 10; i < 50; i++) {
      clients[i]!.ws.close();
    }
  });
});
