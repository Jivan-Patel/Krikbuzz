import type { SimulateActionInput, SimulateResponse } from '@krikbuzz/shared';
import { prisma } from '../lib/prisma.js';
import { AppError } from '../middleware/errorHandler.js';
import { getMatchDetail, recordDelivery } from '../services/match.service.js';
import { generateSimulatedDelivery } from './deliveryGenerator.js';
import { DEMO_MATCH_ID, resetDemoMatch } from './demoMatch.js';

class SimulatorManager {
  private readonly timers = new Map<string, NodeJS.Timeout>();
  private readonly resetTimers = new Map<string, NodeJS.Timeout>();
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
      clearInterval(timer);
      this.timers.delete(matchId);
    }
  }

  private startTimer(matchId: string, intervalMs: number): void {
    this.clearTimer(matchId);
    const timer = setInterval(() => {
      void this.tick(matchId).catch((err) => {
        console.error(`Simulator tick error for match ${matchId}:`, err);
        this.clearTimer(matchId);
      });
    }, intervalMs);
    this.timers.set(matchId, timer);
  }

  private async tick(matchId: string): Promise<SimulateResponse['lastBall'] | undefined> {
    return this.runSerialized(matchId, () => this.tickInternal(matchId));
  }

  private async tickInternal(matchId: string): Promise<SimulateResponse['lastBall'] | undefined> {
    const match = await prisma.match.findUnique({
      where: { id: matchId },
      include: { innings: true },
    });

    if (!match || match.status !== 'live' || match.simStatus === 'completed') {
      this.clearTimer(matchId);
      return undefined;
    }

    const activeInnings = match.innings.find((i) => i.inningsNumber === match.currentInnings);
    if (!activeInnings || activeInnings.isCompleted || !activeInnings.strikerName || !activeInnings.bowlerName) {
      this.clearTimer(matchId);
      return undefined;
    }

    const delivery = generateSimulatedDelivery(
      activeInnings.strikerName,
      activeInnings.bowlerName,
    );
    const { ball, match: updatedMatch } = await recordDelivery(matchId, delivery);

    if (updatedMatch.status === 'completed') {
      this.clearTimer(matchId);
      if (matchId === DEMO_MATCH_ID) {
        const existingReset = this.resetTimers.get(matchId);
        if (existingReset) clearTimeout(existingReset);
        const resetTimer = setTimeout(() => {
          this.resetTimers.delete(matchId);
          void this.runSerialized(matchId, async () => {
            await resetDemoMatch();
            this.startTimer(matchId, updatedMatch.simIntervalMs || 3000);
          });
        }, 5000);
        this.resetTimers.set(matchId, resetTimer);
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
          this.clearTimer(matchId);
          await prisma.match.update({
            where: { id: matchId },
            data: { simStatus: 'paused' },
          });
          const detail = await getMatchDetail(matchId);
          return { match: detail };
        }

        case 'stop': {
          this.clearTimer(matchId);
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
          if (this.timers.has(matchId) || match.simStatus === 'running') {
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
    for (const timer of this.resetTimers.values()) {
      clearTimeout(timer);
    }
    this.resetTimers.clear();
  }
}

export const simulatorManager = new SimulatorManager();
