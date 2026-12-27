import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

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
const { recordDelivery } = await import('../../src/services/match.service.js');
const { recoverPendingCompletedOvers, scoreCompletedOver } = await import(
  '../../src/services/prediction.service.js'
);

const app = createApp();

let adminToken = '';
let fan1Token = '';
let fan2Token = '';

beforeAll(async () => {
  await prisma.$connect();
});

beforeEach(async () => {
  await prisma.prediction.deleteMany({});
  await prisma.matchLeaderboardEntry.deleteMany({});
  await prisma.globalLeaderboardEntry.deleteMany({});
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

  const s1 = await request(app).post('/api/auth/signup').send({
    name: 'Fan One',
    email: 'fan1@krikbuzz.test',
    password: 'FanPassword123!',
  });
  fan1Token = s1.body.token;

  const s2 = await request(app).post('/api/auth/signup').send({
    name: 'Fan Two',
    email: 'fan2@krikbuzz.test',
    password: 'FanPassword123!',
  });
  fan2Token = s2.body.token;
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe('Predictions & Leaderboards integration (PostgreSQL)', () => {
  it('enforces auth, lock window, and one prediction per user per over (including concurrent)', async () => {
    const created = await request(app)
      .post('/api/matches')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ teamA: 'India', teamB: 'Australia', oversLimit: 5 });
    const matchId = created.body.match.id;

    // Guest rejected
    const guestRes = await request(app)
      .post(`/api/matches/${matchId}/predictions`)
      .send({ innings: 1, over: 0, bucket: '0-5' });
    expect(guestRes.status).toBe(401);

    // Upcoming match rejected
    const upcomingRes = await request(app)
      .post(`/api/matches/${matchId}/predictions`)
      .set('Authorization', `Bearer ${fan1Token}`)
      .send({ innings: 1, over: 0, bucket: '0-5' });
    expect(upcomingRes.status).toBe(409);

    // Start match and bowl 1 ball in over 0
    await request(app)
      .post(`/api/matches/${matchId}/simulate`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ action: 'step' });

    // Over 0 is now locked
    const lockedRes = await request(app)
      .post(`/api/matches/${matchId}/predictions`)
      .set('Authorization', `Bearer ${fan1Token}`)
      .send({ innings: 1, over: 0, bucket: '0-5' });
    expect(lockedRes.status).toBe(409);
    expect(lockedRes.body.error.code).toBe('PREDICTION_LOCKED');

    // Concurrent duplicate submissions for over 1: only 1 succeeds, other gets 409
    const [r1, r2] = await Promise.all([
      request(app)
        .post(`/api/matches/${matchId}/predictions`)
        .set('Authorization', `Bearer ${fan1Token}`)
        .send({ innings: 1, over: 1, bucket: '6-10' }),
      request(app)
        .post(`/api/matches/${matchId}/predictions`)
        .set('Authorization', `Bearer ${fan1Token}`)
        .send({ innings: 1, over: 1, bucket: '0-5' }),
    ]);

    const statuses = [r1.status, r2.status].sort();
    expect(statuses).toEqual([201, 409]);
  });

  it('evaluates predictions idempotently on over completion and updates match & global leaderboards', async () => {
    const created = await request(app)
      .post('/api/matches')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ teamA: 'MI', teamB: 'CSK', oversLimit: 5 });
    const matchId = created.body.match.id;

    // Set match live without bowling yet
    await request(app)
      .post(`/api/matches/${matchId}/simulate`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ action: 'start', intervalMs: 30000 });
    await request(app)
      .post(`/api/matches/${matchId}/simulate`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ action: 'pause' });

    // Fan 1 predicts '6-10' for over 0 (exact if 8 runs scored -> 10 pts)
    // Fan 2 predicts '0-5' for over 0 (adjacent if 8 runs scored -> 3 pts)
    const p1 = await request(app)
      .post(`/api/matches/${matchId}/predictions`)
      .set('Authorization', `Bearer ${fan1Token}`)
      .send({ innings: 1, over: 0, bucket: '6-10' });
    expect(p1.status).toBe(201);

    const p2 = await request(app)
      .post(`/api/matches/${matchId}/predictions`)
      .set('Authorization', `Bearer ${fan2Token}`)
      .send({ innings: 1, over: 0, bucket: '0-5' });
    expect(p2.status).toBe(201);

    // Bowl 6 legal deliveries totaling 8 runs in over 0 (4 + 1 + 1 + 1 + 1 + 0 = 8)
    const runsPerBall = [4, 1, 1, 1, 1, 0];
    for (const runs of runsPerBall) {
      await recordDelivery(matchId, { runs });
    }

    // Verify match leaderboard
    const matchLb = await request(app).get(`/api/matches/${matchId}/leaderboard`);
    expect(matchLb.status).toBe(200);
    expect(matchLb.body.entries).toHaveLength(2);
    expect(matchLb.body.entries[0]).toMatchObject({
      rank: 1,
      name: 'Fan One',
      totalPoints: 10,
      exactCount: 1,
      accuracy: 100,
    });
    expect(matchLb.body.entries[1]).toMatchObject({
      rank: 2,
      name: 'Fan Two',
      totalPoints: 3,
      exactCount: 0,
      adjacentCount: 1,
      accuracy: 30,
    });

    // Verify global leaderboard
    const globalLb = await request(app)
      .get('/api/leaderboard')
      .set('Authorization', `Bearer ${fan2Token}`);
    expect(globalLb.status).toBe(200);
    expect(globalLb.body.entries[0].totalPoints).toBe(10);
    expect(globalLb.body.currentUserEntry.rank).toBe(2);

    // Verify user's prediction history
    const myPreds = await request(app)
      .get(`/api/matches/${matchId}/predictions/me`)
      .set('Authorization', `Bearer ${fan1Token}`);
    expect(myPreds.status).toBe(200);
    expect(myPreds.body.predictions[0]).toMatchObject({
      status: 'evaluated',
      actualRuns: 8,
      pointsAwarded: 10,
      isExact: true,
    });
  });

  it('voids pending predictions when innings completes early (all-out)', async () => {
    const created = await request(app)
      .post('/api/matches')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ teamA: 'Alpha', teamB: 'Beta', oversLimit: 5, maxWickets: 1 });
    const matchId = created.body.match.id;

    await request(app)
      .post(`/api/matches/${matchId}/simulate`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ action: 'start', intervalMs: 30000 });
    await request(app)
      .post(`/api/matches/${matchId}/simulate`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ action: 'pause' });

    await request(app)
      .post(`/api/matches/${matchId}/predictions`)
      .set('Authorization', `Bearer ${fan1Token}`)
      .send({ innings: 1, over: 0, bucket: '6-10' });

    // 1st ball takes the only wicket -> innings 1 ends mid-over 0
    await recordDelivery(matchId, { isWicket: true, wicketType: 'bowled' });

    const myPreds = await request(app)
      .get(`/api/matches/${matchId}/predictions/me`)
      .set('Authorization', `Bearer ${fan1Token}`);
    expect(myPreds.body.predictions[0].status).toBe('void');
    expect(myPreds.body.predictions[0].pointsAwarded).toBe(0);
  });

  it('locks over on wide/no-ball, keeps next over open between overs, and prevents first-ball race', async () => {
    const created = await request(app)
      .post('/api/matches')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ teamA: 'India', teamB: 'England', oversLimit: 5 });
    const matchId = created.body.match.id;

    await request(app)
      .post(`/api/matches/${matchId}/simulate`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ action: 'start', intervalMs: 30000 });
    await request(app)
      .post(`/api/matches/${matchId}/simulate`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ action: 'pause' });

    // Over 2 is rejected before Over 0 starts
    const futureRes = await request(app)
      .post(`/api/matches/${matchId}/predictions`)
      .set('Authorization', `Bearer ${fan1Token}`)
      .send({ innings: 1, over: 2, bucket: '6-10' });
    expect(futureRes.status).toBe(409);

    // Wide on first delivery of Over 0 immediately locks Over 0 (legalBalls is still 0)
    await recordDelivery(matchId, { extraType: 'wide', runs: 0 });
    const lockedByWide = await request(app)
      .post(`/api/matches/${matchId}/predictions`)
      .set('Authorization', `Bearer ${fan1Token}`)
      .send({ innings: 1, over: 0, bucket: '0-5' });
    expect(lockedByWide.status).toBe(409);

    // Complete Over 0 (6 legal balls) -> between overs (1.0), Over 1 is open
    for (let i = 0; i < 6; i++) {
      await recordDelivery(matchId, { runs: 1 });
    }

    // Race between submitting prediction for Over 1 and recording the first ball of Over 1
    const [predRes, ballRes] = await Promise.all([
      request(app)
        .post(`/api/matches/${matchId}/predictions`)
        .set('Authorization', `Bearer ${fan2Token}`)
        .send({ innings: 1, over: 1, bucket: '6-10' }),
      recordDelivery(matchId, { extraType: 'no_ball', runs: 1 }),
    ]);

    expect(ballRes.ball.over).toBe(1);
    if (predRes.status === 201) {
      expect(predRes.body.prediction.over).toBe(1);
    } else {
      expect(predRes.status).toBe(409);
      expect(predRes.body.error.code).toBe('PREDICTION_LOCKED');
    }
  });

  it('scores 10,000 predictions atomically via bulk SQL without delaying balls and is safe to rerun', async () => {
    const created = await request(app)
      .post('/api/matches')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ teamA: 'Scale A', teamB: 'Scale B', oversLimit: 5 });
    const matchId = created.body.match.id;

    await request(app)
      .post(`/api/matches/${matchId}/simulate`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ action: 'start', intervalMs: 30000 });
    await request(app)
      .post(`/api/matches/${matchId}/simulate`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ action: 'pause' });

    const totalUsers = 10_000;
    const users = Array.from({ length: totalUsers }, (_, i) => ({
      id: `bulk-u-${i}`,
      name: `Bulk Fan ${i}`,
      email: `bulk-${i}@krikbuzz.test`,
      passwordHash: 'not-used',
    }));
    await prisma.user.createMany({ data: users });

    const predictions = users.map((u, i) => ({
      userId: u.id,
      matchId,
      loopNumber: 1,
      inningsNumber: 1,
      over: 0,
      bucket: i % 2 === 0 ? ('SIX_TO_TEN' as const) : ('ZERO_TO_FIVE' as const),
    }));
    await prisma.prediction.createMany({ data: predictions });

    for (let i = 0; i < 5; i++) {
      await recordDelivery(matchId, { runs: 1 });
    }
    const t0 = performance.now();
    await recordDelivery(matchId, { runs: 3 });
    const elapsedMs = performance.now() - t0;
    expect(elapsedMs).toBeLessThan(15000);

    const evaluatedCount = await prisma.prediction.count({
      where: { matchId, status: 'evaluated' },
    });
    expect(evaluatedCount).toBe(totalUsers);

    const exactSample = await prisma.matchLeaderboardEntry.findUnique({
      where: { matchId_userId: { matchId, userId: 'bulk-u-0' } },
    });
    const adjSample = await prisma.globalLeaderboardEntry.findUnique({
      where: { userId: 'bulk-u-1' },
    });
    expect(exactSample?.totalPoints).toBe(10);
    expect(adjSample?.totalPoints).toBe(3);

    const rerun = await scoreCompletedOver(matchId, 1, 1, 0);
    expect(rerun.scoredCount).toBe(0);
    const startup = await recoverPendingCompletedOvers();
    expect(startup.oversScored).toBe(0);

    const exactAfterRerun = await prisma.matchLeaderboardEntry.findUnique({
      where: { matchId_userId: { matchId, userId: 'bulk-u-0' } },
    });
    expect(exactAfterRerun?.totalPoints).toBe(10);
  }, 30_000);

  it('allows predicting on another live match after submitting a prediction on the first match', async () => {
    const m1 = await request(app)
      .post('/api/matches')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ teamA: 'India', teamB: 'Australia', oversLimit: 5 });
    const match1Id = m1.body.match.id as string;
    await request(app)
      .post(`/api/matches/${match1Id}/simulate`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ action: 'start', intervalMs: 30000 });
    await request(app)
      .post(`/api/matches/${match1Id}/simulate`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ action: 'pause' });

    const m2 = await request(app)
      .post('/api/matches')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ teamA: 'England', teamB: 'Pakistan', oversLimit: 5 });
    const match2Id = m2.body.match.id as string;
    await request(app)
      .post(`/api/matches/${match2Id}/simulate`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ action: 'start', intervalMs: 30000 });
    await request(app)
      .post(`/api/matches/${match2Id}/simulate`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ action: 'pause' });

    const p1 = await request(app)
      .post(`/api/matches/${match1Id}/predictions`)
      .set('Authorization', `Bearer ${fan1Token}`)
      .send({ innings: 1, over: 0, bucket: '0-5' });
    expect(p1.status).toBe(201);

    const p2 = await request(app)
      .post(`/api/matches/${match2Id}/predictions`)
      .set('Authorization', `Bearer ${fan1Token}`)
      .send({ innings: 1, over: 0, bucket: '6-10' });
    expect(p2.status).toBe(201);
    expect(p2.body.prediction.matchId).toBe(match2Id);

    const me1 = await request(app)
      .get(`/api/matches/${match1Id}/predictions/me`)
      .set('Authorization', `Bearer ${fan1Token}`);
    const me2 = await request(app)
      .get(`/api/matches/${match2Id}/predictions/me`)
      .set('Authorization', `Bearer ${fan1Token}`);
    expect(me1.body.predictions).toHaveLength(1);
    expect(me1.body.predictions[0].bucket).toBe('0-5');
    expect(me2.body.predictions).toHaveLength(1);
    expect(me2.body.predictions[0].bucket).toBe('6-10');
  });
});
