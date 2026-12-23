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
process.env.INTERNAL_API_SECRET =
  process.env.INTERNAL_API_SECRET ?? 'krikbuzz-internal-dev-secret';

const { createApp } = await import('../../src/app.js');
const { prisma } = await import('../../src/lib/prisma.js');
const { hashPassword } = await import('../../src/lib/password.js');
const { env } = await import('../../src/config/env.js');

const app = createApp();

let adminToken = '';
let fanToken = '';

beforeAll(async () => {
  await prisma.$connect();
});

beforeEach(async () => {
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
  await prisma.$disconnect();
});

describe('External Provider Ingestion integration (PostgreSQL)', () => {
  it('rejects unauthorized /api/internal/ingest requests', async () => {
    const res = await request(app).post('/api/internal/ingest').send({
      source: 'CRICKET_DATA',
      externalId: 'ext-1',
      title: 'India vs England',
      teamA: 'India',
      teamB: 'England',
      status: 'live',
      deliveries: [],
    });

    expect(res.status).toBe(401);
  });

  it('sorts out-of-order deliveries, deduplicates externalEventId, and enforces admin sync toggle', async () => {
    const payload = {
      source: 'CRICKET_DATA',
      externalId: 'ext-match-99',
      title: 'India vs England',
      teamA: 'India',
      teamB: 'England',
      status: 'live',
      oversLimit: 20,
      deliveries: [
        // Intentionally out of order
        {
          externalEventId: 'ext-ball-2',
          inningsNumber: 1,
          over: 0,
          ballInOver: 2,
          batter: 'IND Opener 1',
          bowler: 'ENG Bowler 8',
          runs: 6,
          extraRuns: 0,
          isWicket: false,
          commentary: 'Six!',
          rawPayload: { raw: 2 },
        },
        {
          externalEventId: 'ext-ball-1',
          inningsNumber: 1,
          over: 0,
          ballInOver: 1,
          batter: 'IND Opener 1',
          bowler: 'ENG Bowler 8',
          runs: 4,
          extraRuns: 0,
          isWicket: false,
          commentary: 'Four!',
          rawPayload: { raw: 1 },
        },
      ],
    };

    const first = await request(app)
      .post('/api/internal/ingest')
      .set('x-internal-secret', env.INTERNAL_API_SECRET)
      .send(payload);

    expect(first.status).toBe(200);
    expect(first.body.ingestedCount).toBe(2);
    expect(first.body.deduplicatedCount).toBe(0);
    expect(first.body.match.source).toBe('CRICKET_DATA');
    expect(first.body.match.innings[0].runs).toBe(10);

    const balls = await prisma.ball.findMany({
      where: { matchId: first.body.match.id },
      orderBy: { seq: 'asc' },
    });
    expect(balls.map((b) => b.externalEventId)).toEqual(['ext-ball-1', 'ext-ball-2']);
    expect(balls.map((b) => b.seq)).toEqual([1, 2]);

    // Re-ingest same payload -> must deduplicate cleanly
    const second = await request(app)
      .post('/api/internal/ingest')
      .set('x-internal-secret', env.INTERNAL_API_SECRET)
      .send(payload);

    expect(second.status).toBe(200);
    expect(second.body.ingestedCount).toBe(0);
    expect(second.body.deduplicatedCount).toBe(2);
    expect(second.body.match.innings[0].runs).toBe(10);

    // Verify admin-only sync toggle
    const matchId = first.body.match.id;
    const fanSync = await request(app)
      .post(`/api/matches/${matchId}/sync`)
      .set('Authorization', `Bearer ${fanToken}`)
      .send({ syncEnabled: false });
    expect(fanSync.status).toBe(403);

    const adminSync = await request(app)
      .post(`/api/matches/${matchId}/sync`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ syncEnabled: false });
    expect(adminSync.status).toBe(200);
    expect(adminSync.body.match.syncEnabled).toBe(false);
  });

  it('persists innings snapshots, logs score corrections, and enforces admin provider routes', async () => {
    const snap1 = await request(app)
      .post('/api/internal/ingest')
      .set('x-internal-secret', env.INTERNAL_API_SECRET)
      .send({
        source: 'CRICKET_DATA',
        externalId: 'ext-snap-1',
        title: 'Thailand vs Uzbekistan',
        teamA: 'Thailand',
        teamB: 'Uzbekistan',
        status: 'live',
        statusNote: 'Innings Break',
        bbbAvailable: false,
        oversLimit: 20,
        inningsSnapshots: [
          {
            inningsNumber: 1,
            battingTeam: 'Uzbekistan',
            bowlingTeam: 'Thailand',
            runs: 130,
            wickets: 3,
            legalBalls: 120,
            isCompleted: true,
            battingCard: [
              {
                name: 'Ali Mumtaz',
                runs: 47,
                ballsFaced: 51,
                fours: 7,
                sixes: 1,
                isOut: true,
                dismissalText: 'lbw b Sarawut Maliwan',
              },
            ],
          },
        ],
      });

    expect(snap1.status).toBe(200);
    expect(snap1.body.match.innings[0].runs).toBe(130);
    expect(snap1.body.match.innings[0].battingCard[0].name).toBe('Ali Mumtaz');

    // Provider revises runs downward (130 -> 128) -> must log MatchCorrectionLog
    const snap2 = await request(app)
      .post('/api/internal/ingest')
      .set('x-internal-secret', env.INTERNAL_API_SECRET)
      .send({
        source: 'CRICKET_DATA',
        externalId: 'ext-snap-1',
        title: 'Thailand vs Uzbekistan',
        teamA: 'Thailand',
        teamB: 'Uzbekistan',
        status: 'completed',
        resultText: 'Thailand won by 7 wickets',
        bbbAvailable: false,
        oversLimit: 20,
        inningsSnapshots: [
          {
            inningsNumber: 1,
            battingTeam: 'Uzbekistan',
            bowlingTeam: 'Thailand',
            runs: 128,
            wickets: 3,
            legalBalls: 120,
            isCompleted: true,
          },
        ],
      });

    expect(snap2.status).toBe(200);
    expect(snap2.body.match.status).toBe('completed');
    const corrections = await prisma.matchCorrectionLog.findMany({
      where: { matchId: snap1.body.match.id },
    });
    expect(corrections).toHaveLength(1);
    expect(corrections[0]?.previousRuns).toBe(130);
    expect(corrections[0]?.newRuns).toBe(128);

    // Admin provider status & toggle
    const fanProvider = await request(app)
      .get('/api/admin/provider')
      .set('Authorization', `Bearer ${fanToken}`);
    expect(fanProvider.status).toBe(403);

    const adminProvider = await request(app)
      .get('/api/admin/provider')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(adminProvider.status).toBe(200);
    expect(adminProvider.body.quotaLimit).toBe(100);
  });
});
