import { GeminiProvider } from './ai/geminiProvider.js';
import { setAiProvider } from './ai/provider.js';
import { createApp } from './app.js';
import { env } from './config/env.js';
import { logger } from './lib/logger.js';
import { prisma } from './lib/prisma.js';
import { closeRedis } from './lib/redis.js';
import { recoverPendingCompletedOvers } from './services/prediction.service.js';
import { DEMO_MATCH_ID, ensureDemoMatch } from './simulator/demoMatch.js';
import { simulatorManager } from './simulator/simulatorManager.js';

if (env.GEMINI_API_KEY) {
  setAiProvider(new GeminiProvider(env.GEMINI_API_KEY, env.GEMINI_MODEL));
}

const app = createApp();

const server = app.listen(env.PORT, () => {
  logger.info({ port: env.PORT, env: env.NODE_ENV }, 'Krikbuzz API listening');
  if (env.NODE_ENV !== 'test') {
    void recoverPendingCompletedOvers()
      .catch((err) => {
        logger.warn(
          { err: err instanceof Error ? err.message : 'Unknown' },
          'Pending prediction recovery skipped',
        );
      })
      .then(() => ensureDemoMatch())
      .then(() => simulatorManager.handleAction(DEMO_MATCH_ID, { action: 'start', intervalMs: 3000 }))
      .catch((err) => {
        logger.warn({ err: err instanceof Error ? err.message : 'Unknown' }, 'Demo match init skipped');
      });
  }
});

async function shutdown(signal: string) {
  logger.info({ signal }, 'Shutting down API gracefully');
  simulatorManager.stopAll();
  server.close(async () => {
    await closeRedis();
    await prisma.$disconnect();
    process.exit(0);
  });
}

process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));
