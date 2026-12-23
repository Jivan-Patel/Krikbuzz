import type { ExternalIngestInput } from '@krikbuzz/shared';
import { ProviderRateLimitError, type CricketProviderAdapter } from './adapters/types.js';
import { logger } from './lib/logger.js';
import { DailyQuotaGuard } from './lib/quotaGuard.js';

export interface WorkerOptions {
  apiUrl: string;
  internalSecret: string;
  pollIntervalMs: number;
  dailyQuotaCap: number;
}

export class IngestionWorker {
  private timer: NodeJS.Timeout | null = null;
  private backoffUntil = 0;
  private consecutiveFailures = 0;
  private readonly inFlightMatches = new Set<string>();
  private readonly quota: DailyQuotaGuard;

  constructor(
    private readonly adapter: CricketProviderAdapter,
    private readonly options: WorkerOptions,
  ) {
    this.quota = new DailyQuotaGuard(options.dailyQuotaCap);
  }

  private async postIngest(payload: ExternalIngestInput): Promise<void> {
    await fetch(`${this.options.apiUrl}/api/internal/ingest`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-internal-secret': this.options.internalSecret,
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(8000),
    });
  }

  private async reportProviderState(data: {
    quotaIncrement?: number;
    lastError?: string | null;
    discovery?: boolean;
  }): Promise<void> {
    try {
      await fetch(`${this.options.apiUrl}/api/internal/provider-status`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-internal-secret': this.options.internalSecret,
        },
        body: JSON.stringify({
          source: this.adapter.source,
          ...data,
        }),
        signal: AbortSignal.timeout(3000),
      });
    } catch {
      // Non-blocking status update
    }
  }

  private async isAutoSyncEnabled(): Promise<boolean> {
    try {
      const res = await fetch(`${this.options.apiUrl}/api/internal/provider-status`, {
        headers: { 'x-internal-secret': this.options.internalSecret },
        signal: AbortSignal.timeout(3000),
      });
      if (!res.ok) return true;
      const body = (await res.json()) as { autoSyncEnabled?: boolean };
      return body.autoSyncEnabled !== false;
    } catch {
      return true;
    }
  }

  async syncOnce(): Promise<void> {
    if (Date.now() < this.backoffUntil) {
      return;
    }
    if (!(await this.isAutoSyncEnabled())) {
      return;
    }
    if (!this.quota.canMakeRequest()) {
      logger.warn({ source: this.adapter.source }, 'Daily quota cap reached');
      await this.reportProviderState({ lastError: 'Daily API quota cap reached' });
      return;
    }

    try {
      this.quota.recordRequest();
      const matches = await this.adapter.fetchMatches();
      await this.reportProviderState({ quotaIncrement: 1, discovery: true, lastError: null });

      // Persist all discovered matches (live, upcoming, completed) from currentMatches
      for (const m of matches) {
        if (this.inFlightMatches.has(m.externalId)) continue;
        this.inFlightMatches.add(m.externalId);
        try {
          await this.postIngest({
            source: m.source,
            externalId: m.externalId,
            title: m.title,
            teamA: m.teamA,
            teamB: m.teamB,
            status: m.status,
            statusNote: m.statusNote ?? null,
            tournament: m.tournament ?? null,
            venue: m.venue ?? null,
            matchDate: m.matchDate ?? null,
            resultText: m.status === 'completed' ? (m.statusNote ?? null) : null,
            bbbAvailable: m.bbbAvailable,
            oversLimit: m.oversLimit,
            inningsSnapshots: m.inningsSnapshots,
            deliveries: [],
          });
        } finally {
          this.inFlightMatches.delete(m.externalId);
        }
      }

      // Fetch detailed scorecards (and BBB if enabled) for up to 3 live matches per cycle
      const liveMatches = matches.filter((m) => m.status === 'live').slice(0, 3);
      for (const m of liveMatches) {
        if (!this.quota.canMakeRequest()) break;
        if (this.inFlightMatches.has(m.externalId)) continue;
        this.inFlightMatches.add(m.externalId);
        try {
          this.quota.recordRequest();
          const detail = await this.adapter.fetchMatchDeliveries(m.externalId, {
            bbbEnabled: m.bbbAvailable,
          });
          await this.reportProviderState({ quotaIncrement: m.bbbAvailable ? 2 : 1 });

          await this.postIngest({
            source: detail.match.source,
            externalId: detail.match.externalId,
            title: detail.match.title,
            teamA: detail.match.teamA,
            teamB: detail.match.teamB,
            status: detail.match.status,
            statusNote: detail.match.statusNote ?? null,
            tournament: detail.match.tournament ?? null,
            venue: detail.match.venue ?? null,
            tossWinner: detail.tossWinner ?? null,
            tossChoice: detail.tossChoice ?? null,
            matchDate: detail.match.matchDate ?? null,
            resultText: detail.resultText ?? null,
            bbbAvailable: detail.match.bbbAvailable,
            oversLimit: detail.match.oversLimit,
            inningsSnapshots: detail.inningsSnapshots,
            deliveries: detail.deliveries,
            syncCursor: detail.nextCursor ?? null,
          });
        } finally {
          this.inFlightMatches.delete(m.externalId);
        }
      }

      this.consecutiveFailures = 0;
    } catch (err) {
      if (err instanceof ProviderRateLimitError) {
        this.backoffUntil = Date.now() + err.retryAfterMs;
        logger.warn({ retryAfterMs: err.retryAfterMs }, 'Provider rate-limited; backing off');
        await this.reportProviderState({ lastError: 'Provider HTTP 429 rate-limited' });
        return;
      }

      this.consecutiveFailures += 1;
      const delay = Math.min(300_000, 15_000 * 2 ** Math.min(4, this.consecutiveFailures - 1));
      this.backoffUntil = Date.now() + delay;
      const msg = err instanceof Error ? err.message : 'Unknown error';
      logger.error({ err: msg, backoffMs: delay }, 'Ingestion sync error');
      await this.reportProviderState({ lastError: msg });
    }
  }

  start(): void {
    if (this.timer) return;
    void this.syncOnce();
    this.timer = setInterval(() => {
      void this.syncOnce();
    }, this.options.pollIntervalMs);
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }
}
