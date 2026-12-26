import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(__dirname, '../../../../.env') });

const devDbUrl = process.env.DATABASE_URL;
const testDbUrl = process.env.TEST_DATABASE_URL;

if (!testDbUrl) {
  throw new Error('TEST_DATABASE_URL must be set to run database integration tests.');
}
if (devDbUrl && testDbUrl === devDbUrl) {
  throw new Error('TEST_DATABASE_URL must not match DATABASE_URL (development database).');
}

process.env.NODE_ENV = 'test';
process.env.DATABASE_URL = testDbUrl;
process.env.JWT_SECRET =
  process.env.JWT_SECRET ?? 'test-secret-key-at-least-32-characters-long';

const { createApp } = await import('../../src/app.js');
const { prisma } = await import('../../src/lib/prisma.js');
const { hashPassword } = await import('../../src/lib/password.js');
const { getBallsSince, getMatchDetail, recordDelivery } = await import(
  '../../src/services/match.service.js'
);
const broadcastMod = await import('../../src/lib/broadcast.js');
const aiServiceMod = await import('../../src/services/ai.service.js');
const { DEMO_MATCH_ID, ensureDemoMatch, resetDemoMatch } = await import(
  '../../src/simulator/demoMatch.js'
);
const { simulatorManager } = await import('../../src/simulator/simulatorManager.js');

const app = createApp();

let adminToken = '';
let fanToken = '';

beforeAll(async () => {
  await prisma.$connect();
});

beforeEach(async () => {
  simulatorManager.stopAll();
  await prisma.ball.deleteMany({});
  await prisma.innings.deleteMany({});
  await prisma.matchPlayer.deleteMany({});
  await prisma.match.deleteMany({});
  await prisma.user.deleteMany({});

  const adminHash = await hashPassword('AdminPass123!');
  await prisma.user.create({
    data: {
      name: 'Admin',
      email: 'admin@krikbuzz.test',
      passwordHash: adminHash,
      role: 'admin',
    },
  });

  const adminLogin = await request(app).post('/api/auth/login').send({
    email: 'admin@krikbuzz.test',
    password: 'AdminPass123!',
  });
  adminToken = adminLogin.body.token;

  const fanSignup = await request(app).post('/api/auth/signup').send({
    name: 'Fan',
    email: 'fan@krikbuzz.test',
    password: 'FanPassword123!',
  });
  fanToken = fanSignup.body.token;
});

afterAll(async () => {
  simulatorManager.stopAll();
  await prisma.$disconnect();
});

describe('Match Engine & Simulator integration (PostgreSQL)', () => {
  it('allows admin to create a match and rejects fan/guest', async () => {
    const guestRes = await request(app).post('/api/matches').send({
      teamA: 'India',
      teamB: 'Australia',
    });
    expect(guestRes.status).toBe(401);

    const fanRes = await request(app)
      .post('/api/matches')
      .set('Authorization', `Bearer ${fanToken}`)
      .send({ teamA: 'India', teamB: 'Australia' });
    expect(fanRes.status).toBe(403);

    const adminRes = await request(app)
      .post('/api/matches')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        teamA: 'India',
        teamB: 'Australia',
        oversLimit: 2,
        tournament: 'Test Series',
      });

    expect(adminRes.status).toBe(201);
    expect(adminRes.body.match.title).toBe('India vs Australia');
    expect(adminRes.body.match.status).toBe('upcoming');
    expect(adminRes.body.match.source).toBe('SIMULATOR');
    expect(adminRes.body.match.innings).toHaveLength(1);
  });

  it('lists matches publicly and enforces admin role on simulation controls', async () => {
    const created = await request(app)
      .post('/api/matches')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ teamA: 'Mumbai Indians', teamB: 'Chennai Super Kings', oversLimit: 2 });

    const matchId = created.body.match.id;

    const listRes = await request(app).get('/api/matches');
    expect(listRes.status).toBe(200);
    expect(listRes.body.matches).toHaveLength(1);
    expect(listRes.body.matches[0].id).toBe(matchId);

    const fanSim = await request(app)
      .post(`/api/matches/${matchId}/simulate`)
      .set('Authorization', `Bearer ${fanToken}`)
      .send({ action: 'step' });
    expect(fanSim.status).toBe(403);
  });

  it('persists monotonic ball sequences and supports ?since=<seq> recovery', async () => {
    const created = await request(app)
      .post('/api/matches')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ teamA: 'Team A', teamB: 'Team B', oversLimit: 5 });

    const matchId = created.body.match.id;

    for (let i = 1; i <= 4; i++) {
      const stepRes = await request(app)
        .post(`/api/matches/${matchId}/simulate`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ action: 'step' });

      expect(stepRes.status).toBe(200);
      expect(stepRes.body.lastBall.seq).toBe(i);
    }

    const sinceRes = await request(app).get(`/api/matches/${matchId}/balls?since=2`);
    expect(sinceRes.status).toBe(200);
    expect(sinceRes.body.balls.map((b: { seq: number }) => b.seq)).toEqual([3, 4]);

    const detailRes = await request(app).get(`/api/matches/${matchId}`);
    expect(detailRes.status).toBe(200);
    expect(detailRes.body.match.status).toBe('live');

    const totalBallRuns = (
      await prisma.ball.findMany({ where: { matchId } })
    ).reduce((sum, b) => sum + b.totalRuns, 0);
    expect(detailRes.body.match.innings[0].runs).toBe(totalBallRuns);
  });

  it('completes a 1-over simulated match across both innings with consistent result', async () => {
    const created = await request(app)
      .post('/api/matches')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ teamA: 'Alpha', teamB: 'Beta', oversLimit: 1, maxWickets: 10 });

    const matchId = created.body.match.id;
    let status = 'upcoming';
    let guard = 0;

    while (status !== 'completed' && guard < 40) {
      guard++;
      const stepRes = await request(app)
        .post(`/api/matches/${matchId}/simulate`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ action: 'step' });
      expect(stepRes.status).toBe(200);
      status = stepRes.body.match.status;
    }

    expect(status).toBe('completed');

    const finalRes = await request(app).get(`/api/matches/${matchId}`);
    expect(finalRes.body.match.innings).toHaveLength(2);
    expect(finalRes.body.match.resultText).toBeTruthy();
    expect(finalRes.body.match.simStatus).toBe('completed');
  });

  it('supports start, set_speed, pause, and stop simulation lifecycle', async () => {
    const created = await request(app)
      .post('/api/matches')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ teamA: 'Royals', teamB: 'Titans', oversLimit: 5 });

    const matchId = created.body.match.id;

    const startRes = await request(app)
      .post(`/api/matches/${matchId}/simulate`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ action: 'start', intervalMs: 5000 });
    expect(startRes.status).toBe(200);
    expect(startRes.body.match.simStatus).toBe('running');
    expect(startRes.body.match.simIntervalMs).toBe(5000);

    const speedRes = await request(app)
      .post(`/api/matches/${matchId}/simulate`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ action: 'set_speed', intervalMs: 2000 });
    expect(speedRes.status).toBe(200);
    expect(speedRes.body.match.simIntervalMs).toBe(2000);

    const pauseRes = await request(app)
      .post(`/api/matches/${matchId}/simulate`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ action: 'pause' });
    expect(pauseRes.status).toBe(200);
    expect(pauseRes.body.match.simStatus).toBe('paused');

    const stopRes = await request(app)
      .post(`/api/matches/${matchId}/simulate`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ action: 'stop' });
    expect(stopRes.status).toBe(200);
    expect(stopRes.body.match.simStatus).toBe('idle');
  });

  it('rolls back transaction cleanly when a delivery fails validation', async () => {
    const created = await request(app)
      .post('/api/matches')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ teamA: 'Alpha', teamB: 'Beta', oversLimit: 5 });
    const matchId = created.body.match.id;

    await request(app)
      .post(`/api/matches/${matchId}/simulate`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ action: 'start', intervalMs: 5000 });
    await request(app)
      .post(`/api/matches/${matchId}/simulate`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ action: 'pause' });

    await expect(
      recordDelivery(matchId, {
        extraType: 'wide',
        isWicket: true,
        wicketType: 'bowled',
      }),
    ).rejects.toThrow(/Invalid wicket type/);

    const ballsAfter = await prisma.ball.count({ where: { matchId } });
    const matchAfter = await prisma.match.findUnique({ where: { id: matchId } });
    expect(ballsAfter).toBe(0);
    expect(matchAfter?.nextSeq).toBe(1);
  });

  it('runs two demo loops with rising seq, keeps previous loop balls, scopes detail, clears Ask cache, and broadcasts match_updated', async () => {
    const broadcastSpy = vi.spyOn(broadcastMod, 'broadcastWsMessage');
    const clearCacheSpy = vi.spyOn(aiServiceMod, 'clearAskCache');

    await ensureDemoMatch();
    const demo = await prisma.match.findUnique({ where: { id: DEMO_MATCH_ID } });
    expect(demo?.status).toBe('live');
    expect(demo?.currentLoop).toBe(1);
    expect(demo?.simIntervalMs).toBe(3000);

    // Loop 1 deliveries
    const b1 = await recordDelivery(DEMO_MATCH_ID, { runs: 6 });
    const b2 = await recordDelivery(DEMO_MATCH_ID, { runs: 4 });
    expect(b1.ball.seq).toBe(1);
    expect(b2.ball.seq).toBe(2);

    await resetDemoMatch();

    const reset = await prisma.match.findUnique({ where: { id: DEMO_MATCH_ID } });
    expect(reset?.currentLoop).toBe(2);
    expect(reset?.nextSeq).toBe(3); // seq never resets
    expect(reset?.status).toBe('live');

    // Previous loop balls are preserved in Postgres
    expect(await prisma.ball.count({ where: { matchId: DEMO_MATCH_ID } })).toBe(2);
    expect(clearCacheSpy).toHaveBeenCalled();
    expect(broadcastSpy).toHaveBeenCalledWith({
      type: 'match_updated',
      matchId: DEMO_MATCH_ID,
      status: 'live',
    });

    // Current-loop detail/scorecard starts fresh
    const detailAfterReset = await getMatchDetail(DEMO_MATCH_ID);
    expect(detailAfterReset.recentBalls).toHaveLength(0);
    expect(detailAfterReset.innings).toHaveLength(1);
    expect(detailAfterReset.innings[0]?.runs).toBe(0);

    // Loop 2 delivery continues with rising seq
    const b3 = await recordDelivery(DEMO_MATCH_ID, { runs: 2 });
    expect(b3.ball.seq).toBe(3);

    // Reconnecting fan since=1 recovers end of Loop 1 AND Loop 2 in order
    const replayed = await getBallsSince(DEMO_MATCH_ID, 1, 50);
    expect(replayed.map((b) => b.seq)).toEqual([2, 3]);
  });
});
