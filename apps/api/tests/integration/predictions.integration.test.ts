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
      accuracy: 0,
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
      .send({ innings: 1, over: 1, bucket: '6-10' });

    // 1st ball takes the only wicket -> innings 1 ends mid-over 0
    await recordDelivery(matchId, { isWicket: true, wicketType: 'bowled' });

    const myPreds = await request(app)
      .get(`/api/matches/${matchId}/predictions/me`)
      .set('Authorization', `Bearer ${fan1Token}`);
    expect(myPreds.body.predictions[0].status).toBe('void');
    expect(myPreds.body.predictions[0].pointsAwarded).toBe(0);
  });
});
