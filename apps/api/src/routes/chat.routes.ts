import { Router, type NextFunction, type Request, type Response } from 'express';
import {
  chatQuerySchema,
  moderateChatSchema,
  sendChatSchema,
  type ChatHistoryResponse,
  type SendChatResponse,
} from '@krikbuzz/shared';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { AppError } from '../middleware/errorHandler.js';
import { validateBody } from '../middleware/validate.js';
import {
  deleteChatMessage,
  getChatHistory,
  moderateChat,
  sendChatMessage,
} from '../services/chat.service.js';

export const chatRouter = Router();

chatRouter.get(
  '/matches/:id/chat',
  async (req: Request<{ id: string }>, res: Response<ChatHistoryResponse>, next: NextFunction) => {
    try {
      const parsed = chatQuerySchema.safeParse(req.query);
      if (!parsed.success) {
        next(new AppError(400, 'VALIDATION_ERROR', 'Invalid chat query parameters'));
        return;
      }
      const history = await getChatHistory(req.params.id, parsed.data.before, parsed.data.limit);
      res.status(200).json(history);
    } catch (err) {
      next(err);
    }
  },
);

chatRouter.post(
  '/matches/:id/chat',
  requireAuth,
  validateBody(sendChatSchema),
  async (req: Request<{ id: string }>, res: Response<SendChatResponse>, next: NextFunction) => {
    try {
      const message = await sendChatMessage(req.user!.id, req.params.id, req.body.text);
      res.status(201).json({ message });
    } catch (err) {
      next(err);
    }
  },
);

chatRouter.delete(
  '/matches/:id/chat/:messageId',
  requireAuth,
  requireRole('admin'),
  async (
    req: Request<{ id: string; messageId: string }>,
    res: Response,
    next: NextFunction,
  ) => {
    try {
      await deleteChatMessage(req.user!.id, req.params.id, req.params.messageId);
      res.status(200).json({ ok: true });
    } catch (err) {
      next(err);
    }
  },
);

chatRouter.post(
  '/matches/:id/chat/moderate',
  requireAuth,
  requireRole('admin'),
  validateBody(moderateChatSchema),
  async (req: Request<{ id: string }>, res: Response, next: NextFunction) => {
    try {
      const result = await moderateChat(req.user!.id, req.params.id, req.body);
      res.status(200).json(result);
    } catch (err) {
      next(err);
    }
  },
);
