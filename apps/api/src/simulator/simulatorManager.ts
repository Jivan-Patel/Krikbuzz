import type { SimulateActionInput, SimulateResponse } from '@krikbuzz/shared';
import { prisma } from '../lib/prisma.js';
import { AppError } from '../middleware/errorHandler.js';
import { getMatchDetail, recordDelivery } from '../services/match.service.js';
import { generateSimulatedDelivery } from './deliveryGenerator.js';
import { DEMO_MATCH_ID, resetDemoMatch } from './demoMatch.js';

const MAX_BACKOFF_MS = 30_000;
const DEMO_RESET_DELAY_MS = 5_000;

class SimulatorManager {
  private readonly timers = new Map<string, NodeJS.Timeout>();
  private readonly resetTimers = new Map<string, NodeJS.Timeout>();
  private readonly runningIntervals = new Map<string, number>();
  private readonly consecutiveErrors = new Map<string, number>();
  private readonly locks = new Map<string, Promise<unknown>>();

  private runSerialized<T>(matchId: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.locks.get(matchId) ?? Promise.resolve();
    const next = prev.then(fn, fn);
    const cleanup = next.then(
      () => {
        if (this.locks.get(matchId) === cleanup) {
          this.locks.delete(matchId);
        }
      },
      () => {
        if (this.locks.get(matchId) === cleanup) {
          this.locks.delete(matchId);
        }
      },
    );
    this.locks.set(matchId, cleanup);
    return next;
  }

  private clearTimer(matchId: string): void {
    const timer = this.timers.get(matchId);
    if (timer) {
      clearTimeout(timer);
      this.timers.delete(matchId);
    }
  }

  private clearResetTimer(matchId: string): void {
    const timer = this.resetTimers.get(matchId);
    if (timer) {
      clearTimeout(timer);
      this.resetTimers.delete(matchId);
    }
  }

  private stopLoop(matchId: string): void {
    this.runningIntervals.delete(matchId);
    this.consecutiveErrors.delete(matchId);
    this.clearTimer(matchId);
  }

  private scheduleNextTick(matchId: string, delayMs: number): void {
    this.clearTimer(matchId);
    if (!this.runningIntervals.has(matchId)) return;

    const timer = setTimeout(() => {
      this.timers.delete(matchId);
      void this.runTickLoop(matchId);
    }, delayMs);
    this.timers.set(matchId, timer);
  }

  private startTimer(matchId: string, intervalMs: number): void {
    this.runningIntervals.set(matchId, intervalMs);
    this.consecutiveErrors.delete(matchId);
    this.scheduleNextTick(matchId, intervalMs);
  }

  private scheduleDemoReset(
    matchId: string,
    intervalMs: number,
    attempt = 0,
    baseDelayMs = DEMO_RESET_DELAY_MS,
  ): void {
    this.clearResetTimer(matchId);
    const delayMs =
      attempt === 0
        ? baseDelayMs
        : Math.min(baseDelayMs * Math.pow(2, attempt - 1), MAX_BACKOFF_MS);

    const resetTimer = setTimeout(() => {
      this.resetTimers.delete(matchId);
      void this.runSerialized(matchId, async () => {
        try {
          await resetDemoMatch();
          this.startTimer(matchId, intervalMs);
        } catch (err) {
          console.error(
            `Simulator delayed reset error for match ${matchId} (attempt ${attempt + 1}):`,
            err,
          );
          this.scheduleDemoReset(matchId, intervalMs, attempt + 1, baseDelayMs);
        }
      });
    }, delayMs);
    this.resetTimers.set(matchId, resetTimer);
  }

  private async runTickLoop(matchId: string): Promise<void> {
    await this.runSerialized(matchId, async () => {
      if (!this.runningIntervals.has(matchId)) return;

      try {
        await this.tickInternal(matchId);
        this.consecutiveErrors.delete(matchId);
        const currentInterval = this.runningIntervals.get(matchId);
        if (currentInterval !== undefined) {
          this.scheduleNextTick(matchId, currentInterval);
        }
      } catch (err) {
        const errorCount = (this.consecutiveErrors.get(matchId) ?? 0) + 1;
        this.consecutiveErrors.set(matchId, errorCount);
        console.error(`Simulator tick error for match ${matchId} (attempt ${errorCount}):`, err);

        const baseInterval = this.runningIntervals.get(matchId);
        if (baseInterval !== undefined) {
          const backoffMs = Math.min(baseInterval * Math.pow(2, errorCount - 1), MAX_BACKOFF_MS);
          this.scheduleNextTick(matchId, backoffMs);
        }
      }
    });
  }

  private async tickInternal(matchId: string): Promise<SimulateResponse['lastBall'] | undefined> {
    const match = await prisma.match.findUnique({
      where: { id: matchId },
      include: { innings: true },
    });

    if (!match || match.status !== 'live' || match.simStatus === 'completed') {
      this.stopLoop(matchId);
      return undefined;
    }

    const activeInnings = match.innings.find(
      (i) => i.loopNumber === match.currentLoop && i.inningsNumber === match.currentInnings,
    );
    if (!activeInnings || activeInnings.isCompleted || !activeInnings.strikerName || !activeInnings.bowlerName) {
      this.stopLoop(matchId);
      return undefined;
    }

    const delivery = generateSimulatedDelivery(
      activeInnings.strikerName,
      activeInnings.bowlerName,
    );
    const { ball, match: updatedMatch } = await recordDelivery(matchId, delivery);

    if (updatedMatch.status === 'completed') {
      this.stopLoop(matchId);
      if (matchId === DEMO_MATCH_ID) {
        this.scheduleDemoReset(matchId, updatedMatch.simIntervalMs || 3000);
      }
    }

    return ball;
  }

  async handleAction(matchId: string, input: SimulateActionInput): Promise<SimulateResponse> {
    return this.runSerialized(matchId, async () => {
      const match = await prisma.match.findUnique({
        where: { id: matchId },
        select: {
          id: true,
          source: true,
          status: true,
          simStatus: true,
          simIntervalMs: true,
        },
      });

      if (!match) {
        throw new AppError(404, 'MATCH_NOT_FOUND', 'Match not found');
      }
      if (match.source !== 'SIMULATOR') {
        throw new AppError(400, 'NOT_SIMULATOR_MATCH', 'Simulation controls apply only to SIMULATOR matches');
      }
      if (match.status === 'completed' && input.action !== 'stop') {
        throw new AppError(409, 'MATCH_COMPLETED', 'Match is already completed');
      }

      const intervalMs = input.intervalMs ?? match.simIntervalMs;

      switch (input.action) {
        case 'start':
        case 'resume': {
          this.clearResetTimer(matchId);
          await prisma.match.update({
            where: { id: matchId },
            data: {
              status: 'live',
              simStatus: 'running',
              simIntervalMs: intervalMs,
            },
          });
          this.startTimer(matchId, intervalMs);
          const detail = await getMatchDetail(matchId);
          return { match: detail };
        }

        case 'pause': {
          this.stopLoop(matchId);
          this.clearResetTimer(matchId);
          await prisma.match.update({
            where: { id: matchId },
            data: { simStatus: 'paused' },
          });
          const detail = await getMatchDetail(matchId);
          return { match: detail };
        }

        case 'stop': {
          this.stopLoop(matchId);
          this.clearResetTimer(matchId);
          await prisma.match.update({
            where: { id: matchId },
            data: {
              simStatus: match.status === 'completed' ? 'completed' : 'idle',
            },
          });
          const detail = await getMatchDetail(matchId);
          return { match: detail };
        }

        case 'set_speed': {
          if (!input.intervalMs) {
            throw new AppError(400, 'VALIDATION_ERROR', 'intervalMs is required for set_speed');
          }
          await prisma.match.update({
            where: { id: matchId },
            data: { simIntervalMs: input.intervalMs },
          });
          if (this.timers.has(matchId) || this.runningIntervals.has(matchId) || match.simStatus === 'running') {
            this.startTimer(matchId, input.intervalMs);
          }
          const detail = await getMatchDetail(matchId);
          return { match: detail };
        }

        case 'step': {
          if (match.status === 'upcoming') {
            await prisma.match.update({
              where: { id: matchId },
              data: { status: 'live', simStatus: 'paused' },
            });
          }
          const lastBall = await this.tickInternal(matchId);
          const detail = await getMatchDetail(matchId);
          return { match: detail, ...(lastBall ? { lastBall } : {}) };
        }
      }
    });
  }

  stopAll(): void {
    for (const matchId of this.timers.keys()) {
      this.clearTimer(matchId);
    }
    this.runningIntervals.clear();
    this.consecutiveErrors.clear();
    for (const timer of this.resetTimers.values()) {
      clearTimeout(timer);
    }
    this.resetTimers.clear();
  }
}

export const simulatorManager = new SimulatorManager();
