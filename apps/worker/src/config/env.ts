import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import { z } from 'zod';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(__dirname, '../../../../.env') });
dotenv.config();

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  API_URL: z.string().url().default('http://localhost:4000'),
  INTERNAL_API_SECRET: z.string().min(16).default('krikbuzz-internal-dev-secret'),
  CRICKETDATA_API_KEY: z.string().optional(),
  SPORTMONKS_API_TOKEN: z.string().optional(),
  WORKER_POLL_INTERVAL_MS: z.coerce.number().int().min(15000).default(120000),
  WORKER_DAILY_QUOTA_CAP: z.coerce.number().int().min(1).default(90),
});

const parsed = envSchema.safeParse(process.env);
if (!parsed.success) {
  console.error('Invalid worker environment configuration:', parsed.error.flatten().fieldErrors);
  throw new Error('Invalid worker environment configuration');
}

export const env = parsed.data;
