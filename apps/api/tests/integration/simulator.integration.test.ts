import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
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

const { prisma } = await import('../../src/lib/prisma.js');
const { createMatch } = await import('../../src/services/match.service.js');
const { DEMO_MATCH_ID, ensureDemoMatch } = await import('../../src/simulator/demoMatch.js');
const { simulatorManager } = await import('../../src/simulator/simulatorManager.js');

beforeAll(async () => {
  await prisma.$connect();
});

beforeEach(async () => {
  simulatorManager.stopAll();
  vi.restoreAllMocks();
  await prisma.ball.deleteMany({});
  await prisma.prediction.deleteMany({});
  await prisma.innings.deleteMany({});
  await prisma.matchPlayer.deleteMany({});
  await prisma.match.deleteMany({});
});

afterAll(async () => {
  simulatorManager.stopAll();
  await prisma.$disconnect();
});

describe('Simulator resilience and recovery (PostgreSQL)', () => {
  it('retries with backoff on transient Postgres outage and resumes delivering balls', async () => {
    const created = await createMatch({
      teamA: 'Resilient A',
      teamB: 'Resilient B',
      oversLimit: 5,
      simIntervalMs: 100,
    });

    await simulatorManager.handleAction(created.id, { action: 'start', intervalMs: 100 });

    const originalTx = prisma.$transaction;
    let failCount = 2;
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

    (prisma as unknown as Record<string, unknown>).$transaction = (
      fn: unknown,
      opts?: unknown,
    ) => {
      if (failCount > 0) {
        failCount--;
        return Promise.reject(new Error('Simulated Postgres restart connection error'));
      }
      return (originalTx as (...args: unknown[]) => unknown).call(prisma, fn, opts);
    };

    try {
      // Wait for 2 failed ticks (100ms + 100ms backoff) + recovery tick (200ms)
      await new Promise((r) => setTimeout(r, 900));
      simulatorManager.stopAll();
    } finally {
      (prisma as unknown as Record<string, unknown>).$transaction = originalTx;
    }

    expect(errorSpy).toHaveBeenCalled();
    const balls = await prisma.ball.findMany({
      where: { matchId: created.id },
      orderBy: { seq: 'asc' },
    });
    expect(balls.length).toBeGreaterThanOrEqual(1);
    for (let i = 1; i < balls.length; i++) {
      expect(balls[i]!.seq).toBeGreaterThan(balls[i - 1]!.seq);
    }
  });

  it('catches errors in delayed demo reset and retries until Postgres recovers', async () => {
    await ensureDemoMatch();
    await prisma.match.update({
      where: { id: DEMO_MATCH_ID },
      data: { nextSeq: 5 },
    });

    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const originalTx = prisma.$transaction;
    let failReset = true;

    (prisma as unknown as Record<string, unknown>).$transaction = (
      fn: unknown,
      opts?: unknown,
    ) => {
      if (failReset) {
        failReset = false;
        return Promise.reject(new Error('Simulated DB outage during delayed reset'));
      }
      return (originalTx as (...args: unknown[]) => unknown).call(prisma, fn, opts);
    };

    try {
      // Invoke delayed reset with short baseDelayMs for deterministic test
      (
        simulatorManager as unknown as {
          scheduleDemoReset: (
            id: string,
            intervalMs: number,
            attempt?: number,
            baseDelayMs?: number,
          ) => void;
        }
      ).scheduleDemoReset(DEMO_MATCH_ID, 200, 0, 100);

      // Wait for first failed attempt (100ms) + retry (100ms) + post-reset ticks
      await new Promise((r) => setTimeout(r, 600));
      simulatorManager.stopAll();
    } finally {
      (prisma as unknown as Record<string, unknown>).$transaction = originalTx;
    }

    expect(errorSpy).toHaveBeenCalled();
    const updated = await prisma.match.findUnique({ where: { id: DEMO_MATCH_ID } });
    expect(updated?.currentLoop).toBe(2);
    expect(updated?.nextSeq).toBeGreaterThanOrEqual(5);
  });
});
