import { Router, type NextFunction, type Request, type Response } from 'express';
import {
  paginationQuerySchema,
  submitPredictionSchema,
  type LeaderboardResponse,
  type MyPredictionsResponse,
  type SubmitPredictionResponse,
} from '@krikbuzz/shared';
import { verifyAccessToken } from '../lib/jwt.js';
import { requireAuth } from '../middleware/auth.js';
import { AppError } from '../middleware/errorHandler.js';
import { validateBody } from '../middleware/validate.js';
import { getGlobalLeaderboard, getMatchLeaderboard } from '../services/leaderboard.service.js';
import {
  getGlobalPredictionsForUser,
  getMatchPredictionsForUser,
  submitPrediction,
} from '../services/prediction.service.js';

export const predictionsRouter = Router();

function extractOptionalUserId(req: Request): string | undefined {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) return undefined;
  try {
    return verifyAccessToken(authHeader.slice('Bearer '.length).trim()).sub;
  } catch {
    return undefined;
  }
}

predictionsRouter.post(
  '/matches/:id/predictions',
  requireAuth,
  validateBody(submitPredictionSchema),
  async (
    req: Request<{ id: string }>,
    res: Response<SubmitPredictionResponse>,
    next: NextFunction,
  ) => {
    try {
      const prediction = await submitPrediction(req.user!.id, req.params.id, req.body);
      res.status(201).json({ prediction });
    } catch (err) {
      next(err);
    }
  },
);

predictionsRouter.get(
  '/matches/:id/predictions/me',
  requireAuth,
  async (
    req: Request<{ id: string }>,
    res: Response<MyPredictionsResponse>,
    next: NextFunction,
  ) => {
    try {
      const predictions = await getMatchPredictionsForUser(req.user!.id, req.params.id);
      res.status(200).json({ predictions });
    } catch (err) {
      next(err);
    }
  },
);

predictionsRouter.get(
  '/predictions/me',
  requireAuth,
  async (req: Request, res: Response<MyPredictionsResponse>, next: NextFunction) => {
    try {
      const parsed = paginationQuerySchema.safeParse(req.query);
      if (!parsed.success) {
        next(new AppError(400, 'VALIDATION_ERROR', 'Invalid pagination parameters'));
        return;
      }
      const data = await getGlobalPredictionsForUser(
        req.user!.id,
        parsed.data.page,
        parsed.data.limit,
      );
      res.status(200).json(data);
    } catch (err) {
      next(err);
    }
  },
);

predictionsRouter.get(
  '/matches/:id/leaderboard',
  async (req: Request<{ id: string }>, res: Response<LeaderboardResponse>, next: NextFunction) => {
    try {
      const parsed = paginationQuerySchema.safeParse(req.query);
      if (!parsed.success) {
        next(new AppError(400, 'VALIDATION_ERROR', 'Invalid pagination parameters'));
        return;
      }
      const userId = extractOptionalUserId(req);
      const data = await getMatchLeaderboard(
        req.params.id,
        parsed.data.page,
        parsed.data.limit,
        userId,
      );
      res.status(200).json(data);
    } catch (err) {
      next(err);
    }
  },
);

predictionsRouter.get(
  '/leaderboard',
  async (req: Request, res: Response<LeaderboardResponse>, next: NextFunction) => {
    try {
      const parsed = paginationQuerySchema.safeParse(req.query);
      if (!parsed.success) {
        next(new AppError(400, 'VALIDATION_ERROR', 'Invalid pagination parameters'));
        return;
      }
      const userId = extractOptionalUserId(req);
      const data = await getGlobalLeaderboard(parsed.data.page, parsed.data.limit, userId);
      res.status(200).json(data);
    } catch (err) {
      next(err);
    }
  },
);
