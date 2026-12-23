import type { MatchSource } from '@krikbuzz/shared';
import { env } from '../config/env.js';
import { prisma } from '../lib/prisma.js';

function todayDateKey(): string {
  return new Date().toISOString().slice(0, 10);
}

export async function getProviderStatus(source: MatchSource = 'CRICKET_DATA') {
  const dateKey = todayDateKey();
  const [config, quota] = await Promise.all([
    prisma.providerConfig.findUnique({ where: { source } }),
    prisma.providerQuota.findUnique({
      where: { source_dateKey: { source, dateKey } },
    }),
  ]);

  return {
    source,
    configured: Boolean(env.CRICKETDATA_API_KEY),
    autoSyncEnabled: config?.autoSyncEnabled ?? true,
    lastDiscoveryAt: config?.lastDiscoveryAt ? config.lastDiscoveryAt.toISOString() : null,
    lastError: config?.lastError ?? null,
    quotaUsedToday: quota?.requestCount ?? 0,
    quotaLimit: 100,
  };
}

export async function updateProviderStatus(params: {
  source: MatchSource;
  quotaIncrement?: number;
  lastError?: string | null;
  discovery?: boolean;
}) {
  const dateKey = todayDateKey();

  if (params.quotaIncrement && params.quotaIncrement > 0) {
    await prisma.providerQuota.upsert({
      where: { source_dateKey: { source: params.source, dateKey } },
      create: {
        source: params.source,
        dateKey,
        requestCount: params.quotaIncrement,
      },
      update: {
        requestCount: { increment: params.quotaIncrement },
      },
    });
  }

  await prisma.providerConfig.upsert({
    where: { source: params.source },
    create: {
      source: params.source,
      lastDiscoveryAt: params.discovery ? new Date() : null,
      lastError: params.lastError ?? null,
    },
    update: {
      ...(params.discovery ? { lastDiscoveryAt: new Date() } : {}),
      ...(params.lastError !== undefined ? { lastError: params.lastError } : {}),
    },
  });
}

export async function setAutoSyncEnabled(source: MatchSource, enabled: boolean) {
  await prisma.providerConfig.upsert({
    where: { source },
    create: { source, autoSyncEnabled: enabled },
    update: { autoSyncEnabled: enabled },
  });
  return getProviderStatus(source);
}
