import type {
  ExternalDeliveryInput,
  ExternalInningsSnapshot,
  MatchSource,
  MatchStatus,
} from '@krikbuzz/shared';

export interface ExternalMatchSummary {
  externalId: string;
  source: MatchSource;
  title: string;
  teamA: string;
  teamB: string;
  status: MatchStatus;
  statusNote?: string;
  tournament?: string;
  venue?: string;
  matchDate?: string;
  bbbAvailable: boolean;
  oversLimit: number;
  inningsSnapshots: ExternalInningsSnapshot[];
}

export interface ProviderFetchResult {
  match: ExternalMatchSummary;
  tossWinner?: string;
  tossChoice?: string;
  resultText?: string;
  inningsSnapshots: ExternalInningsSnapshot[];
  deliveries: ExternalDeliveryInput[];
  nextCursor?: string;
}

export class ProviderRateLimitError extends Error {
  public readonly retryAfterMs: number;

  constructor(message: string, retryAfterMs = 60000) {
    super(message);
    this.retryAfterMs = retryAfterMs;
  }
}

export interface CricketProviderAdapter {
  readonly source: MatchSource;
  fetchMatches(): Promise<ExternalMatchSummary[]>;
  fetchMatchDeliveries(
    externalId: string,
    options?: { bbbEnabled?: boolean; sinceCursor?: string },
  ): Promise<ProviderFetchResult>;
}
