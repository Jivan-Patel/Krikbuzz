import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import { z } from 'zod';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(__dirname, '../../../../.env') });
dotenv.config();

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  REALTIME_PORT: z.coerce.number().int().positive().default(4001),
  DATABASE_URL: z.string().min(1, 'DATABASE_URL is required'),
  REDIS_URL: z.string().optional(),
  INTERNAL_API_SECRET: z
    .string()
    .min(16, 'INTERNAL_API_SECRET must be at least 16 characters')
    .default('krikbuzz-internal-dev-secret'),
});

const parsed = envSchema.safeParse(process.env);
if (!parsed.success) {
  console.error('Invalid realtime environment configuration:', parsed.error.flatten().fieldErrors);
  throw new Error('Invalid realtime environment configuration');
}

if (
  parsed.data.NODE_ENV === 'production' &&
  parsed.data.INTERNAL_API_SECRET === 'krikbuzz-internal-dev-secret'
) {
  throw new Error('INTERNAL_API_SECRET must be set to a unique secret in production');
}

export const env = parsed.data;
