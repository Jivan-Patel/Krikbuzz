import { Router, type NextFunction, type Request, type Response } from 'express';
import rateLimit from 'express-rate-limit';
import { loginSchema, signupSchema, type AuthResponse, type MeResponse } from '@krikbuzz/shared';
import { env } from '../config/env.js';
import { requireAuth } from '../middleware/auth.js';
import { validateBody } from '../middleware/validate.js';
import { loginUser, signupUser } from '../services/auth.service.js';

export const authRouter = Router();

const authRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: env.NODE_ENV === 'test' ? 1000 : 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    error: {
      code: 'RATE_LIMITED',
      message: 'Too many authentication attempts, please try again later',
    },
  },
});

authRouter.post(
  '/auth/signup',
  authRateLimiter,
  validateBody(signupSchema),
  async (req: Request, res: Response<AuthResponse>, next: NextFunction) => {
    try {
      const result = await signupUser(req.body);
      res.status(201).json(result);
    } catch (err) {
      next(err);
    }
  },
);

authRouter.post(
  '/auth/login',
  authRateLimiter,
  validateBody(loginSchema),
  async (req: Request, res: Response<AuthResponse>, next: NextFunction) => {
    try {
      const result = await loginUser(req.body);
      res.status(200).json(result);
    } catch (err) {
      next(err);
    }
  },
);

authRouter.get('/auth/me', requireAuth, (req: Request, res: Response<MeResponse>) => {
  res.status(200).json({ user: req.user! });
});
