import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AiProvider } from '../../src/ai/provider.js';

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
const { AiProviderError, setAiProvider } = await import('../../src/ai/provider.js');
const { generateBallCommentaryJob, generateSummaryJob } = await import('../../src/ai/aiWorker.js');
const { HybridChatModerator } = await import('../../src/chat/moderator.js');
const { askRateLimiter, clearAskCache } = await import('../../src/services/ai.service.js');
const { recordDelivery } = await import('../../src/services/match.service.js');

const app = createApp();

let adminToken = '';
let fanToken = '';
let matchId = '';

beforeAll(async () => {
  await prisma.$connect();
});

beforeEach(async () => {
  askRateLimiter.reset();
  clearAskCache();
  await prisma.aiUsageLog.deleteMany({});
  await prisma.aiSummary.deleteMany({});
  await prisma.aiCommentary.deleteMany({});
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

  const created = await request(app)
    .post('/api/matches')
    .set('Authorization', `Bearer ${adminToken}`)
    .send({ teamA: 'India', teamB: 'Australia', oversLimit: 5 });
  matchId = created.body.match.id;

  await request(app)
    .post(`/api/matches/${matchId}/simulate`)
    .set('Authorization', `Bearer ${adminToken}`)
    .send({ action: 'start', intervalMs: 30000 });
  await request(app)
    .post(`/api/matches/${matchId}/simulate`)
    .set('Authorization', `Bearer ${adminToken}`)
    .send({ action: 'pause' });

  await recordDelivery(matchId, { runs: 4 });
});

afterEach(() => {
  setAiProvider(null);
  vi.restoreAllMocks();
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe('Gemini AI integration (PostgreSQL)', () => {
  it('generates ball commentary idempotently and logs token usage', async () => {
    const generateMock = vi.fn().mockResolvedValue({
      text: 'Cracking boundary through cover!',
      model: 'gemini-2.5-flash-lite',
      inputTokens: 150,
      outputTokens: 20,
    });
    const mockProvider: AiProvider = {
      model: 'gemini-2.5-flash-lite',
      isConfigured: () => true,
      generate: generateMock,
    };
    setAiProvider(mockProvider);

    await generateBallCommentaryJob(matchId, 1);
    // Second call for same (matchId, seq) must be skipped idempotently
    await generateBallCommentaryJob(matchId, 1);

    expect(generateMock).toHaveBeenCalledTimes(1);

    const aiRes = await request(app).get(`/api/matches/${matchId}/ai`);
    expect(aiRes.status).toBe(200);
    expect(aiRes.body.commentaries).toHaveLength(1);
    expect(aiRes.body.commentaries[0].text).toBe('Cracking boundary through cover!');

    const logs = await prisma.aiUsageLog.findMany({ where: { feature: 'ball_commentary' } });
    expect(logs).toHaveLength(1);
    expect(logs[0]?.inputTokens).toBe(150);
    expect(logs[0]?.outputTokens).toBe(20);
  });

  it('generates and stores structured match summary and handles invalid AI JSON safely', async () => {
    const badProvider: AiProvider = {
      model: 'gemini-2.5-flash-lite',
      isConfigured: () => true,
      generate: vi.fn().mockResolvedValue({
        text: 'not-valid-json',
        model: 'gemini-2.5-flash-lite',
        inputTokens: 100,
        outputTokens: 10,
      }),
    };
    setAiProvider(badProvider);

    await generateSummaryJob(matchId, 'innings', 1);
    const failedLogs = await prisma.aiUsageLog.findMany({ where: { success: false } });
    expect(failedLogs).toHaveLength(1);

    const goodProvider: AiProvider = {
      model: 'gemini-2.5-flash-lite',
      isConfigured: () => true,
      generate: vi.fn().mockResolvedValue({
        text: JSON.stringify({
          summary: 'India scored 4/0 after the opening ball.',
          highlights: ['Opener struck a boundary', 'Strong start', 'Tight line'],
        }),
        model: 'gemini-2.5-flash-lite',
        inputTokens: 200,
        outputTokens: 45,
      }),
    };
    setAiProvider(goodProvider);

    await generateSummaryJob(matchId, 'innings', 1);
    const aiRes = await request(app).get(`/api/matches/${matchId}/ai`);
    expect(aiRes.body.summaries).toHaveLength(1);
    expect(aiRes.body.summaries[0].highlights).toHaveLength(3);
  });

  it('serves grounded Ask the Match responses, enforces auth, and caches identical queries', async () => {
    const unauth = await request(app)
      .post(`/api/matches/${matchId}/ask`)
      .send({ question: 'Who is batting?' });
    expect(unauth.status).toBe(401);

    const unavailable = await request(app)
      .post(`/api/matches/${matchId}/ask`)
      .set('Authorization', `Bearer ${fanToken}`)
      .send({ question: 'Who is batting?' });
    expect(unavailable.status).toBe(503);

    const generateMock = vi.fn().mockResolvedValue({
      text: 'India are 4/0 after 0.1 overs.',
      model: 'gemini-2.5-flash-lite',
      inputTokens: 300,
      outputTokens: 25,
    });
    setAiProvider({
      model: 'gemini-2.5-flash-lite',
      isConfigured: () => true,
      generate: generateMock,
    });

    const ok1 = await request(app)
      .post(`/api/matches/${matchId}/ask`)
      .set('Authorization', `Bearer ${fanToken}`)
      .send({ question: 'What is the score?' });
    expect(ok1.status).toBe(200);
    expect(ok1.body.answer).toContain('4/0');
    expect(ok1.body.groundedAtSeq).toBe(1);

    // Cached second call should not hit provider again
    const ok2 = await request(app)
      .post(`/api/matches/${matchId}/ask`)
      .set('Authorization', `Bearer ${fanToken}`)
      .send({ question: '  what is the score?  ' });
    expect(ok2.status).toBe(200);
    expect(generateMock).toHaveBeenCalledTimes(1);
  });

  it('fails open in HybridChatModerator when Gemini times out', async () => {
    setAiProvider({
      model: 'gemini-2.5-flash-lite',
      isConfigured: () => true,
      generate: vi
        .fn()
        .mockRejectedValue(new AiProviderError('Timeout', 'AI_TIMEOUT', { isTimeout: true })),
    });

    const mod = new HybridChatModerator();
    const res = await mod.moderate('What a great cover drive!');
    expect(res.allowed).toBe(true);
  });
});
