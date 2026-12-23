import type {
  ExternalDeliveryInput,
  ExternalInningsSnapshot,
  ExtraType,
  MatchStatus,
  WicketType,
} from '@krikbuzz/shared';
import { z } from 'zod';
import {
  ProviderRateLimitError,
  type CricketProviderAdapter,
  type ExternalMatchSummary,
  type ProviderFetchResult,
} from './types.js';

const scoreEntrySchema = z.object({
  r: z.number().int().min(0).default(0),
  w: z.number().int().min(0).max(10).default(0),
  o: z.number().min(0).default(0),
  inning: z.string().min(1),
});

const cricketDataMatchSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  matchType: z.string().optional(),
  status: z.string().optional(),
  venue: z.string().optional(),
  dateTimeGMT: z.string().optional(),
  teams: z.array(z.string()).min(2),
  score: z.array(scoreEntrySchema).optional(),
  bbbEnabled: z.boolean().optional(),
  matchStarted: z.boolean().optional(),
  matchEnded: z.boolean().optional(),
  tossWinner: z.string().optional(),
  tossChoice: z.string().optional(),
});

const cricketDataMatchesResponseSchema = z.object({
  status: z.string(),
  reason: z.string().optional(),
  data: z.array(cricketDataMatchSchema).default([]),
});

const scorecardBatterSchema = z.object({
  batsman: z.object({ name: z.string().min(1) }),
  dismissal: z.string().optional(),
  'dismissal-text': z.string().optional(),
  r: z.number().int().min(0).default(0),
  b: z.number().int().min(0).default(0),
  '4s': z.number().int().min(0).default(0),
  '6s': z.number().int().min(0).default(0),
});

const scorecardBowlerSchema = z.object({
  bowler: z.object({ name: z.string().min(1) }),
  o: z.number().min(0).default(0),
  r: z.number().int().min(0).default(0),
  w: z.number().int().min(0).default(0),
});

const scorecardInningSchema = z.object({
  inning: z.string().min(1),
  batting: z.array(scorecardBatterSchema).default([]),
  bowling: z.array(scorecardBowlerSchema).default([]),
});

const cricketDataScorecardResponseSchema = z.object({
  status: z.string(),
  reason: z.string().optional(),
  data: cricketDataMatchSchema.extend({
    scorecard: z.array(scorecardInningSchema).default([]),
  }),
});

const cricketDataBallSchema = z.object({
  id: z.string().optional(),
  innings: z.number().int().min(1).max(2).default(1),
  over: z.number().int().min(0),
  ball: z.number().int().min(1).max(6),
  batsman: z.string().min(1),
  bowler: z.string().min(1),
  runs: z.number().int().min(0).default(0),
  extras: z.number().int().min(0).default(0),
  extraType: z.string().nullable().optional(),
  wicket: z.boolean().optional(),
  wicketType: z.string().nullable().optional(),
  commentary: z.string().nullable().optional(),
});

const cricketDataBbbResponseSchema = z.object({
  status: z.string(),
  reason: z.string().optional(),
  data: cricketDataMatchSchema.extend({
    bbb: z.array(cricketDataBallSchema).default([]),
  }),
});

export function oversDecimalToLegalBalls(overs: number): number {
  const completed = Math.floor(overs);
  const frac = Math.round((overs - completed) * 10);
  return completed * 6 + Math.min(5, Math.max(0, frac));
}

function mapMatchStatus(m: z.infer<typeof cricketDataMatchSchema>): MatchStatus {
  if (m.matchEnded) return 'completed';
  if (m.matchStarted) return 'live';
  return 'upcoming';
}

function inferTeamsForInning(
  inningLabel: string,
  teamA: string,
  teamB: string,
  idx: number,
): { battingTeam: string; bowlingTeam: string } {
  const lower = inningLabel.toLowerCase();
  if (lower.includes(teamA.toLowerCase())) {
    return { battingTeam: teamA, bowlingTeam: teamB };
  }
  if (lower.includes(teamB.toLowerCase())) {
    return { battingTeam: teamB, bowlingTeam: teamA };
  }
  return idx === 0
    ? { battingTeam: teamA, bowlingTeam: teamB }
    : { battingTeam: teamB, bowlingTeam: teamA };
}

function mapOversLimit(matchType?: string): number {
  switch (matchType?.toLowerCase()) {
    case 'odi':
      return 50;
    case 'test':
      return 90;
    default:
      return 20;
  }
}

function mapExtraType(raw?: string | null): ExtraType | null {
  switch (raw?.toLowerCase()) {
    case 'wd':
    case 'wide':
      return 'wide';
    case 'nb':
    case 'no_ball':
    case 'noball':
      return 'no_ball';
    case 'b':
    case 'bye':
      return 'bye';
    case 'lb':
    case 'leg_bye':
    case 'legbye':
      return 'leg_bye';
    default:
      return null;
  }
}

function mapWicketType(raw?: string | null): WicketType | null {
  switch (raw?.toLowerCase()) {
    case 'bowled':
      return 'bowled';
    case 'caught':
      return 'caught';
    case 'lbw':
      return 'lbw';
    case 'run out':
    case 'run_out':
      return 'run_out';
    case 'stumped':
      return 'stumped';
    case 'hit wicket':
    case 'hit_wicket':
      return 'hit_wicket';
    default:
      return null;
  }
}

function mapScoreArrayToSnapshots(
  m: z.infer<typeof cricketDataMatchSchema>,
): ExternalInningsSnapshot[] {
  const teamA = m.teams[0]!;
  const teamB = m.teams[1]!;
  return (m.score ?? []).slice(0, 2).map((s, idx) => {
    const { battingTeam, bowlingTeam } = inferTeamsForInning(s.inning, teamA, teamB, idx);
    return {
      inningsNumber: idx + 1,
      battingTeam,
      bowlingTeam,
      runs: s.r,
      wickets: s.w,
      legalBalls: oversDecimalToLegalBalls(s.o),
      isCompleted: Boolean(m.matchEnded) || (idx === 0 && (m.score?.length ?? 0) > 1),
    };
  });
}

export class CricketDataAdapter implements CricketProviderAdapter {
  public readonly source = 'CRICKET_DATA' as const;
  private readonly baseUrl: string;
  private readonly apiKey: string;
  private readonly fetchImpl: typeof fetch;

  constructor(
    apiKey: string,
    baseUrl = 'https://api.cricapi.com/v1',
    fetchImpl: typeof fetch = fetch,
  ) {
    this.apiKey = apiKey;
    this.baseUrl = baseUrl;
    this.fetchImpl = fetchImpl;
  }

  private async requestJson(endpoint: string, params: Record<string, string>): Promise<unknown> {
    const url = new URL(`${this.baseUrl}/${endpoint}`);
    url.searchParams.set('apikey', this.apiKey);
    for (const [k, v] of Object.entries(params)) {
      url.searchParams.set(k, v);
    }

    const res = await this.fetchImpl(url.toString(), {
      signal: AbortSignal.timeout(8000),
    });

    if (res.status === 429) {
      throw new ProviderRateLimitError('CricketData.org rate limit reached', 120000);
    }
    if (!res.ok) {
      throw new Error(`CricketData.org HTTP ${res.status}`);
    }

    return res.json();
  }

  private mapMatchSummary(m: z.infer<typeof cricketDataMatchSchema>): ExternalMatchSummary {
    return {
      externalId: m.id,
      source: 'CRICKET_DATA',
      title: m.name,
      teamA: m.teams[0]!,
      teamB: m.teams[1]!,
      status: mapMatchStatus(m),
      statusNote: m.status,
      venue: m.venue,
      matchDate: m.dateTimeGMT,
      bbbAvailable: Boolean(m.bbbEnabled),
      oversLimit: mapOversLimit(m.matchType),
      inningsSnapshots: mapScoreArrayToSnapshots(m),
    };
  }

  async fetchMatches(): Promise<ExternalMatchSummary[]> {
    const raw = await this.requestJson('currentMatches', { offset: '0' });
    const parsed = cricketDataMatchesResponseSchema.safeParse(raw);
    if (!parsed.success || parsed.data.status !== 'success') {
      const reason = parsed.success ? parsed.data.reason : 'Invalid JSON structure';
      throw new Error(`Invalid CricketData.org currentMatches response: ${reason ?? 'unknown'}`);
    }

    return parsed.data.data.map((m) => this.mapMatchSummary(m));
  }

  async fetchMatchDeliveries(
    externalId: string,
    options?: { bbbEnabled?: boolean; sinceCursor?: string },
  ): Promise<ProviderFetchResult> {
    const scRaw = await this.requestJson('match_scorecard', { id: externalId });
    const scParsed = cricketDataScorecardResponseSchema.safeParse(scRaw);
    if (!scParsed.success || scParsed.data.status !== 'success') {
      const reason = scParsed.success ? scParsed.data.reason : 'Invalid JSON structure';
      throw new Error(`Invalid CricketData.org match_scorecard response: ${reason ?? 'unknown'}`);
    }

    const m = scParsed.data.data;
    const summary = this.mapMatchSummary(m);
    const baseSnapshots = summary.inningsSnapshots;

    // Merge detailed batting/bowling cards from scorecard into innings snapshots
    const inningsSnapshots: ExternalInningsSnapshot[] = m.scorecard.slice(0, 2).map((sc, idx) => {
      const base = baseSnapshots[idx];
      const { battingTeam, bowlingTeam } = inferTeamsForInning(
        sc.inning,
        summary.teamA,
        summary.teamB,
        idx,
      );
      return {
        inningsNumber: idx + 1,
        battingTeam: base?.battingTeam ?? battingTeam,
        bowlingTeam: base?.bowlingTeam ?? bowlingTeam,
        runs: base?.runs ?? sc.batting.reduce((acc, b) => acc + b.r, 0),
        wickets: base?.wickets ?? sc.batting.filter((b) => Boolean(b.dismissal)).length,
        legalBalls: base?.legalBalls ?? 0,
        isCompleted: base?.isCompleted ?? Boolean(m.matchEnded),
        battingCard: sc.batting.map((b) => ({
          name: b.batsman.name,
          runs: b.r,
          ballsFaced: b.b,
          fours: b['4s'],
          sixes: b['6s'],
          isOut: Boolean(b.dismissal),
          dismissalText: b['dismissal-text'] ?? b.dismissal ?? null,
        })),
        bowlingCard: sc.bowling.map((bw) => ({
          name: bw.bowler.name,
          bowlingBalls: oversDecimalToLegalBalls(bw.o),
          runsConceded: bw.r,
          wicketsTaken: bw.w,
        })),
      };
    });

    let deliveries: ExternalDeliveryInput[] = [];
    if (options?.bbbEnabled || m.bbbEnabled) {
      const bbbRaw = await this.requestJson('match_bbb', { id: externalId });
      const bbbParsed = cricketDataBbbResponseSchema.safeParse(bbbRaw);
      if (bbbParsed.success && bbbParsed.data.status === 'success') {
        deliveries = bbbParsed.data.data.bbb.map((b) => ({
          externalEventId: b.id ?? `inn${b.innings}-${b.over}.${b.ball}`,
          inningsNumber: b.innings,
          over: b.over,
          ballInOver: b.ball,
          batter: b.batsman,
          bowler: b.bowler,
          runs: b.runs,
          extraRuns: b.extras,
          extraType: mapExtraType(b.extraType),
          isWicket: Boolean(b.wicket),
          wicketType: b.wicket ? (mapWicketType(b.wicketType) ?? 'caught') : null,
          commentary: b.commentary ?? null,
          rawPayload: b,
        }));
      }
    }

    return {
      match: summary,
      tossWinner: m.tossWinner,
      tossChoice: m.tossChoice,
      resultText: m.matchEnded ? m.status : undefined,
      inningsSnapshots: inningsSnapshots.length > 0 ? inningsSnapshots : baseSnapshots,
      deliveries,
    };
  }
}
