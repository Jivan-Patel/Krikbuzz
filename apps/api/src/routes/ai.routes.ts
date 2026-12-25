import { Router, type NextFunction, type Request, type Response } from 'express';
import {
  askMatchSchema,
  type AskMatchResponse,
  type MatchAiResponse,
} from '@krikbuzz/shared';
import { requireAuth } from '../middleware/auth.js';
import { validateBody } from '../middleware/validate.js';
import { askMatchQuestion, getMatchAiData } from '../services/ai.service.js';

export const aiRouter = Router();

aiRouter.get(
  '/matches/:id/ai',
  async (req: Request<{ id: string }>, res: Response<MatchAiResponse>, next: NextFunction) => {
    try {
      const data = await getMatchAiData(req.params.id);
      res.status(200).json(data);
    } catch (err) {
      next(err);
    }
  },
);

aiRouter.post(
  '/matches/:id/ask',
  requireAuth,
  validateBody(askMatchSchema),
  async (req: Request<{ id: string }>, res: Response<AskMatchResponse>, next: NextFunction) => {
    try {
      const answer = await askMatchQuestion(req.user!.id, req.params.id, req.body.question);
      res.status(200).json(answer);
    } catch (err) {
      next(err);
    }
  },
);
