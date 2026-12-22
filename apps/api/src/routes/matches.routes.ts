import { Router, type NextFunction, type Request, type Response } from 'express';
import {
  ballsQuerySchema,
  createMatchSchema,
  externalIngestSchema,
  listMatchesQuerySchema,
  simulateActionSchema,
  syncControlSchema,
  type BallsResponse,
  type MatchDetailResponse,
  type MatchListResponse,
  type SimulateResponse,
} from '@krikbuzz/shared';
import { env } from '../config/env.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { AppError } from '../middleware/errorHandler.js';
import { validateBody } from '../middleware/validate.js';
import {
  createMatch,
  getBallsSince,
  getMatchDetail,
  ingestExternalMatch,
  listMatches,
  toggleMatchSync,
} from '../services/match.service.js';
import { simulatorManager } from '../simulator/simulatorManager.js';

export const matchesRouter = Router();

matchesRouter.get(
  '/matches',
  async (req: Request, res: Response<MatchListResponse>, next: NextFunction) => {
    try {
      const parsed = listMatchesQuerySchema.safeParse(req.query);
      if (!parsed.success) {
        next(new AppError(400, 'VALIDATION_ERROR', 'Invalid match query parameters'));
        return;
      }
      const matches = await listMatches(parsed.data);
      res.status(200).json({ matches });
    } catch (err) {
      next(err);
    }
  },
);

matchesRouter.get(
  '/matches/:id',
  async (req: Request<{ id: string }>, res: Response<MatchDetailResponse>, next: NextFunction) => {
    try {
      const match = await getMatchDetail(req.params.id);
      res.status(200).json({ match });
    } catch (err) {
      next(err);
    }
  },
);

matchesRouter.get(
  '/matches/:id/balls',
  async (req: Request<{ id: string }>, res: Response<BallsResponse>, next: NextFunction) => {
    try {
      const parsed = ballsQuerySchema.safeParse(req.query);
      if (!parsed.success) {
        next(new AppError(400, 'VALIDATION_ERROR', 'Invalid balls query parameters'));
        return;
      }
      const balls = await getBallsSince(req.params.id, parsed.data.since, parsed.data.limit);
      res.status(200).json({ balls });
    } catch (err) {
      next(err);
    }
  },
);

matchesRouter.post(
  '/matches',
  requireAuth,
  requireRole('admin'),
  validateBody(createMatchSchema),
  async (req: Request, res: Response<MatchDetailResponse>, next: NextFunction) => {
    try {
      const match = await createMatch(req.body);
      res.status(201).json({ match });
    } catch (err) {
      next(err);
    }
  },
);

matchesRouter.post(
  '/matches/:id/simulate',
  requireAuth,
  requireRole('admin'),
  validateBody(simulateActionSchema),
  async (req: Request<{ id: string }>, res: Response<SimulateResponse>, next: NextFunction) => {
    try {
      const result = await simulatorManager.handleAction(req.params.id, req.body);
      res.status(200).json(result);
    } catch (err) {
      next(err);
    }
  },
);

matchesRouter.post(
  '/matches/:id/sync',
  requireAuth,
  requireRole('admin'),
  validateBody(syncControlSchema),
  async (req: Request<{ id: string }>, res: Response<MatchDetailResponse>, next: NextFunction) => {
    try {
      const match = await toggleMatchSync(req.params.id, req.body.syncEnabled);
      res.status(200).json({ match });
    } catch (err) {
      next(err);
    }
  },
);

matchesRouter.post(
  '/internal/ingest',
  validateBody(externalIngestSchema),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const secret = req.headers['x-internal-secret'];
      if (secret !== env.INTERNAL_API_SECRET) {
        next(new AppError(401, 'UNAUTHORIZED', 'Invalid internal API secret'));
        return;
      }
      const result = await ingestExternalMatch(req.body);
      res.status(200).json(result);
    } catch (err) {
      next(err);
    }
  },
);
