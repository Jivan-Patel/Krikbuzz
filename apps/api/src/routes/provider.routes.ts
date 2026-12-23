import { Router, type NextFunction, type Request, type Response } from 'express';
import { z } from 'zod';
import { env } from '../config/env.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { AppError } from '../middleware/errorHandler.js';
import { validateBody } from '../middleware/validate.js';
import { ingestExternalMatch } from '../services/match.service.js';
import {
  getProviderStatus,
  setAutoSyncEnabled,
  updateProviderStatus,
} from '../services/provider.service.js';

export const providerRouter = Router();

const providerToggleSchema = z.object({
  autoSyncEnabled: z.boolean(),
});

providerRouter.get(
  '/internal/provider-status',
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      if (req.headers['x-internal-secret'] !== env.INTERNAL_API_SECRET) {
        next(new AppError(401, 'UNAUTHORIZED', 'Invalid internal API secret'));
        return;
      }
      const status = await getProviderStatus('CRICKET_DATA');
      res.status(200).json(status);
    } catch (err) {
      next(err);
    }
  },
);

providerRouter.post(
  '/internal/provider-status',
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      if (req.headers['x-internal-secret'] !== env.INTERNAL_API_SECRET) {
        next(new AppError(401, 'UNAUTHORIZED', 'Invalid internal API secret'));
        return;
      }
      await updateProviderStatus(req.body);
      res.status(200).json({ ok: true });
    } catch (err) {
      next(err);
    }
  },
);

providerRouter.get(
  '/admin/provider',
  requireAuth,
  requireRole('admin'),
  async (_req: Request, res: Response, next: NextFunction) => {
    try {
      const status = await getProviderStatus('CRICKET_DATA');
      res.status(200).json(status);
    } catch (err) {
      next(err);
    }
  },
);

providerRouter.post(
  '/admin/provider/toggle',
  requireAuth,
  requireRole('admin'),
  validateBody(providerToggleSchema),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const status = await setAutoSyncEnabled('CRICKET_DATA', req.body.autoSyncEnabled);
      res.status(200).json(status);
    } catch (err) {
      next(err);
    }
  },
);

providerRouter.post(
  '/admin/provider/sync',
  requireAuth,
  requireRole('admin'),
  async (_req: Request, res: Response, next: NextFunction) => {
    try {
      if (!env.CRICKETDATA_API_KEY) {
        next(new AppError(503, 'PROVIDER_UNCONFIGURED', 'CRICKETDATA_API_KEY is not configured'));
        return;
      }

      const url = `https://api.cricapi.com/v1/currentMatches?apikey=${encodeURIComponent(env.CRICKETDATA_API_KEY)}&offset=0`;
      const apiRes = await fetch(url, { signal: AbortSignal.timeout(8000) });
      if (!apiRes.ok) {
        await updateProviderStatus({
          source: 'CRICKET_DATA',
          quotaIncrement: 1,
          lastError: `HTTP ${apiRes.status}`,
        });
        next(new AppError(502, 'PROVIDER_ERROR', `Provider returned HTTP ${apiRes.status}`));
        return;
      }

      const raw = (await apiRes.json()) as {
        status?: string;
        reason?: string;
        data?: Array<{
          id: string;
          name: string;
          matchType?: string;
          status?: string;
          venue?: string;
          dateTimeGMT?: string;
          teams: string[];
          score?: Array<{ r: number; w: number; o: number; inning: string }>;
          bbbEnabled?: boolean;
          matchStarted?: boolean;
          matchEnded?: boolean;
        }>;
      };

      if (raw.status !== 'success' || !Array.isArray(raw.data)) {
        const reason = raw.reason ?? 'Invalid provider response';
        await updateProviderStatus({
          source: 'CRICKET_DATA',
          quotaIncrement: 1,
          lastError: reason,
        });
        next(new AppError(502, 'PROVIDER_ERROR', reason));
        return;
      }

      let synced = 0;
      for (const m of raw.data) {
        if (!m.id || !m.name || !Array.isArray(m.teams) || m.teams.length < 2) continue;
        const status = m.matchEnded ? 'completed' : m.matchStarted ? 'live' : 'upcoming';
        const oversLimit = m.matchType?.toLowerCase() === 'odi' ? 50 : m.matchType?.toLowerCase() === 'test' ? 90 : 20;
        const teamA = m.teams[0]!;
        const teamB = m.teams[1]!;

        const inningsSnapshots = (m.score ?? []).slice(0, 2).map((s, idx) => {
          const completed = Math.floor(s.o);
          const frac = Math.round((s.o - completed) * 10);
          const legalBalls = completed * 6 + Math.min(5, Math.max(0, frac));
          const isTeamB = s.inning.toLowerCase().includes(teamB.toLowerCase());
          const battingTeam = isTeamB ? teamB : idx === 1 ? teamB : teamA;
          const bowlingTeam = battingTeam === teamA ? teamB : teamA;
          return {
            inningsNumber: idx + 1,
            battingTeam,
            bowlingTeam,
            runs: s.r,
            wickets: s.w,
            legalBalls,
            isCompleted: Boolean(m.matchEnded) || (idx === 0 && (m.score?.length ?? 0) > 1),
          };
        });

        await ingestExternalMatch({
          source: 'CRICKET_DATA',
          externalId: m.id,
          title: m.name,
          teamA,
          teamB,
          status,
          statusNote: m.status ?? null,
          venue: m.venue ?? null,
          matchDate: m.dateTimeGMT ?? null,
          resultText: m.matchEnded ? (m.status ?? null) : null,
          bbbAvailable: Boolean(m.bbbEnabled),
          oversLimit,
          inningsSnapshots,
          deliveries: [],
        });
        synced++;
      }

      await updateProviderStatus({
        source: 'CRICKET_DATA',
        quotaIncrement: 1,
        discovery: true,
        lastError: null,
      });

      const providerStatus = await getProviderStatus('CRICKET_DATA');
      res.status(200).json({ synced, provider: providerStatus });
    } catch (err) {
      next(err);
    }
  },
);
