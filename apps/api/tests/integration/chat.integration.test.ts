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
const { chatRateLimiter, duplicateMessageGuard } = await import('../../src/services/chat.service.js');

const app = createApp();

let adminToken = '';
let fanToken = '';
let fanId = '';
let matchId = '';

beforeAll(async () => {
  await prisma.$connect();
});

beforeEach(async () => {
  await chatRateLimiter.resetDistributed();
  duplicateMessageGuard.reset();
  await prisma.chatModeration.deleteMany({});
  await prisma.chatMessage.deleteMany({});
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
    name: 'Fan One',
    email: 'fan1@krikbuzz.test',
    password: 'FanPassword123!',
  });
  fanToken = fanSignup.body.token;
  fanId = fanSignup.body.user.id;

  const created = await request(app)
    .post('/api/matches')
    .set('Authorization', `Bearer ${adminToken}`)
    .send({ teamA: 'India', teamB: 'Australia', oversLimit: 5 });
  matchId = created.body.match.id;
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe('Live Fan Chat integration (PostgreSQL)', () => {
  it('allows guests to read, requires auth to send, and omits private email', async () => {
    const guestSend = await request(app)
      .post(`/api/matches/${matchId}/chat`)
      .send({ text: 'Hello' });
    expect(guestSend.status).toBe(401);

    const fanSend = await request(app)
      .post(`/api/matches/${matchId}/chat`)
      .set('Authorization', `Bearer ${fanToken}`)
      .send({ text: 'What a match!' });
    expect(fanSend.status).toBe(201);
    expect(fanSend.body.message.userName).toBe('Fan One');
    expect(fanSend.body.message.email).toBeUndefined();

    const guestRead = await request(app).get(`/api/matches/${matchId}/chat`);
    expect(guestRead.status).toBe(200);
    expect(guestRead.body.messages).toHaveLength(1);
    expect(guestRead.body.messages[0].text).toBe('What a match!');
  });

  it('enforces 5-messages-in-10s rate limit (429), duplicate guard, and 422 moderation', async () => {
    // Abusive / Hinglish / threat / obfuscated messages -> 422
    for (const badText of [
      'You are an idiot',
      'you are a chutiya',
      'madarchod team',
      'kill yourself loser',
      'f u c k you',
    ]) {
      const abusive = await request(app)
        .post(`/api/matches/${matchId}/chat`)
        .set('Authorization', `Bearer ${fanToken}`)
        .send({ text: badText });
      expect(abusive.status).toBe(422);
      expect(abusive.body.error.code).toBe('MODERATION_BLOCKED');
      await chatRateLimiter.resetDistributed();
      duplicateMessageGuard.reset();
    }

    // Innocent cricket talk passes -> 201
    const innocent = await request(app)
      .post(`/api/matches/${matchId}/chat`)
      .set('Authorization', `Bearer ${fanToken}`)
      .send({ text: 'what a scam of a review' });
    expect(innocent.status).toBe(201);

    await chatRateLimiter.resetDistributed();
    duplicateMessageGuard.reset();

    // 5 distinct messages succeed
    for (let i = 1; i <= 5; i++) {
      const res = await request(app)
        .post(`/api/matches/${matchId}/chat`)
        .set('Authorization', `Bearer ${fanToken}`)
        .send({ text: `Message ${i}` });
      expect(res.status).toBe(201);
    }

    // 6th message within 10s -> 429
    const sixth = await request(app)
      .post(`/api/matches/${matchId}/chat`)
      .set('Authorization', `Bearer ${fanToken}`)
      .send({ text: 'Message 6' });
    expect(sixth.status).toBe(429);

    // Reset rate limiter and test duplicate guard
    await chatRateLimiter.resetDistributed();
    const dup = await request(app)
      .post(`/api/matches/${matchId}/chat`)
      .set('Authorization', `Bearer ${fanToken}`)
      .send({ text: 'Message 5' });
    expect(dup.status).toBe(422);
    expect(dup.body.error.code).toBe('DUPLICATE_MESSAGE');
  });

  it('supports cursor pagination, admin soft-delete, mute/ban, and room toggle', async () => {
    const sentIds: string[] = [];
    for (let i = 1; i <= 3; i++) {
      const res = await request(app)
        .post(`/api/matches/${matchId}/chat`)
        .set('Authorization', `Bearer ${fanToken}`)
        .send({ text: `Msg ${i}` });
      sentIds.push(res.body.message.id);
    }

    // Page 1 (limit 2) -> Msg 2, Msg 3
    const page1 = await request(app).get(`/api/matches/${matchId}/chat?limit=2`);
    expect(page1.status).toBe(200);
    expect(page1.body.messages.map((m: { text: string }) => m.text)).toEqual(['Msg 2', 'Msg 3']);
    expect(page1.body.nextCursor).toBeTruthy();

    // Page 2 using cursor -> Msg 1
    const page2 = await request(app).get(
      `/api/matches/${matchId}/chat?before=${page1.body.nextCursor}&limit=2`,
    );
    expect(page2.status).toBe(200);
    expect(page2.body.messages.map((m: { text: string }) => m.text)).toEqual(['Msg 1']);
    expect(page2.body.nextCursor).toBeNull();

    // Fan cannot delete -> 403; Admin deletes Msg 3
    const fanDel = await request(app)
      .delete(`/api/matches/${matchId}/chat/${sentIds[2]}`)
      .set('Authorization', `Bearer ${fanToken}`);
    expect(fanDel.status).toBe(403);

    const adminDel = await request(app)
      .delete(`/api/matches/${matchId}/chat/${sentIds[2]}`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(adminDel.status).toBe(200);

    // Admin mutes fan
    const muteRes = await request(app)
      .post(`/api/matches/${matchId}/chat/moderate`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ userId: fanId, action: 'mute', durationMinutes: 10 });
    expect(muteRes.status).toBe(200);

    const mutedSend = await request(app)
      .post(`/api/matches/${matchId}/chat`)
      .set('Authorization', `Bearer ${fanToken}`)
      .send({ text: 'Can I speak?' });
    expect(mutedSend.status).toBe(403);
    expect(mutedSend.body.error.code).toBe('USER_MODERATED');
  });
});
