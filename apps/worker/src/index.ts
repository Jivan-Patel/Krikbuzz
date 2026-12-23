import { CricketDataAdapter } from './adapters/cricketDataAdapter.js';
import { env } from './config/env.js';
import { IngestionWorker } from './worker.js';

let worker: IngestionWorker | null = null;

if (!env.CRICKETDATA_API_KEY) {
  console.log(
    'Krikbuzz Worker idle: CRICKETDATA_API_KEY not configured (simulator remains available).',
  );
} else {
  const adapter = new CricketDataAdapter(env.CRICKETDATA_API_KEY);
  worker = new IngestionWorker(adapter, {
    apiUrl: env.API_URL,
    internalSecret: env.INTERNAL_API_SECRET,
    pollIntervalMs: env.WORKER_POLL_INTERVAL_MS,
    dailyQuotaCap: env.WORKER_DAILY_QUOTA_CAP,
  });
  worker.start();
  console.log(
    `Krikbuzz Worker started (poll=${env.WORKER_POLL_INTERVAL_MS}ms, cap=${env.WORKER_DAILY_QUOTA_CAP}/day)`,
  );
}

function shutdown(signal: string) {
  console.log(`Worker received ${signal}, stopping...`);
  worker?.stop();
  process.exit(0);
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
