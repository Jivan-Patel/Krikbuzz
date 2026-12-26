import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import { z } from 'zod';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
// Load root .env if present (monorepo root is 3 levels up from apps/api/src/config)
dotenv.config({ path: path.resolve(__dirname, '../../../../.env') });
dotenv.config();

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(4000),
  DATABASE_URL: z.string().min(1, 'DATABASE_URL is required'),
  JWT_SECRET: z.string().min(32, 'JWT_SECRET must be at least 32 characters'),
  JWT_EXPIRES_IN: z.string().min(1).default('24h'),
  CORS_ORIGIN: z.string().min(1).default('http://localhost:5173'),
  REALTIME_URL: z.string().url().default('http://localhost:4001'),
  INTERNAL_API_SECRET: z.string().min(16).default('krikbuzz-internal-dev-secret'),
  REDIS_URL: z.string().optional(),
  CRICKETDATA_API_KEY: z.string().optional(),
  GEMINI_API_KEY: z.string().optional(),
  GEMINI_MODEL: z.string().min(1).default('gemini-3.5-flash-lite'),
  GEMINI_MAX_RPM: z.coerce.number().int().min(1).max(1000).default(12),
  AI_COMMENTARY_ENABLED: z
    .string()
    .optional()
    .transform((v) => v !== 'false'),
  GEMINI_CHAT_MODERATION: z
    .string()
    .optional()
    .transform((v) => v !== 'false'),
});

const parsed = envSchema.safeParse(process.env);
if (!parsed.success) {
  console.error('Invalid environment configuration:', parsed.error.flatten().fieldErrors);
  throw new Error('Invalid environment configuration');
}

if (
  parsed.data.NODE_ENV === 'production' &&
  parsed.data.INTERNAL_API_SECRET === 'krikbuzz-internal-dev-secret'
) {
  throw new Error('INTERNAL_API_SECRET must be set to a unique secret in production');
}

export const env = parsed.data;
