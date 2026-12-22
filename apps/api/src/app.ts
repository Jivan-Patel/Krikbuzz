import cors from 'cors';
import express from 'express';
import helmet from 'helmet';
import { env } from './config/env.js';
import { logger } from './lib/logger.js';
import { errorHandler } from './middleware/errorHandler.js';
import { aiRouter } from './routes/ai.routes.js';
import { authRouter } from './routes/auth.routes.js';
import { chatRouter } from './routes/chat.routes.js';
import { healthRouter } from './routes/health.routes.js';
import { matchesRouter } from './routes/matches.routes.js';
import { predictionsRouter } from './routes/predictions.routes.js';
import { providerRouter } from './routes/provider.routes.js';

export function createApp(registerExtraRoutes?: (app: express.Express) => void) {
  const app = express();
  app.set('trust proxy', 1);
  app.use(helmet() as unknown as express.RequestHandler);

  app.use((req, res, next) => {
    const start = performance.now();
    res.on('finish', () => {
      logger.info({
        method: req.method,
        path: req.path,
        status: res.statusCode,
        durationMs: Math.round(performance.now() - start),
      });
    });
    next();
  });

  app.use(
    cors({
      origin: env.CORS_ORIGIN.split(',').map((origin) => origin.trim()),
      credentials: false,
    }),
  );
  app.use(express.json({ limit: '100kb' }));

  app.use('/api', healthRouter);
  app.use('/api', authRouter);
  app.use('/api', matchesRouter);
  app.use('/api', predictionsRouter);
  app.use('/api', chatRouter);
  app.use('/api', aiRouter);
  app.use('/api', providerRouter);

  if (registerExtraRoutes) {
    registerExtraRoutes(app);
  }

  app.use((_req, res) => {
    res.status(404).json({
      error: {
        code: 'NOT_FOUND',
        message: 'Route not found',
      },
    });
  });

  app.use(errorHandler);

  return app;
}
