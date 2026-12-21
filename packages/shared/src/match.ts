import { z } from 'zod';

export const MATCH_SOURCES = ['SIMULATOR', 'CRICKET_DATA', 'SPORTMONKS'] as const;
export type MatchSource = (typeof MATCH_SOURCES)[number];

export const MATCH_STATUSES = ['upcoming', 'live', 'completed'] as const;
export type MatchStatus = (typeof MATCH_STATUSES)[number];

export const EXTRA_TYPES = ['wide', 'no_ball', 'bye', 'leg_bye'] as const;
export type ExtraType = (typeof EXTRA_TYPES)[number];

export const WICKET_TYPES = [
  'bowled',
  'caught',
  'lbw',
  'run_out',
  'stumped',
  'hit_wicket',
] as const;
export type WicketType = (typeof WICKET_TYPES)[number];

export const SIM_STATUSES = ['idle', 'running', 'paused', 'completed'] as const;
export type SimStatus = (typeof SIM_STATUSES)[number];

export const SIM_ACTIONS = ['start', 'pause', 'resume', 'step', 'stop', 'set_speed'] as const;
export type SimAction = (typeof SIM_ACTIONS)[number];

export const createMatchSchema = z.object({
  title: z.string().trim().min(3).max(120).optional(),
  teamA: z.string().trim().min(2, 'Team A is required').max(60),
  teamB: z.string().trim().min(2, 'Team B is required').max(60),
  oversLimit: z.number().int().min(1).max(50).default(20),
  maxWickets: z.number().int().min(1).max(10).default(10),
  tournament: z.string().trim().max(100).optional(),
  venue: z.string().trim().max(100).optional(),
  source: z.enum(MATCH_SOURCES).default('SIMULATOR'),
  simIntervalMs: z.number().int().min(500).max(30000).default(3000),
});

export type CreateMatchInput = z.infer<typeof createMatchSchema>;

export const simulateActionSchema = z.object({
  action: z.enum(SIM_ACTIONS),
  intervalMs: z.number().int().min(500).max(30000).optional(),
});

export type SimulateActionInput = z.infer<typeof simulateActionSchema>;

export const listMatchesQuerySchema = z.object({
  status: z.enum(MATCH_STATUSES).optional(),
  source: z.enum(MATCH_SOURCES).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});

export const ballsQuerySchema = z.object({
  since: z.coerce.number().int().min(0).default(0),
  limit: z.coerce.number().int().min(1).max(200).default(100),
});

export const syncControlSchema = z.object({
  syncEnabled: z.boolean().optional(),
});

export type SyncControlInput = z.infer<typeof syncControlSchema>;

export const externalDeliverySchema = z.object({
  externalEventId: z.string().trim().min(1),
  inningsNumber: z.number().int().min(1).max(2),
  over: z.number().int().min(0),
  ballInOver: z.number().int().min(1).max(6),
  batter: z.string().trim().min(1),
  bowler: z.string().trim().min(1),
  runs: z.number().int().min(0).default(0),
  extraRuns: z.number().int().min(0).default(0),
  extraType: z.enum(EXTRA_TYPES).nullable().optional(),
  isWicket: z.boolean().default(false),
  wicketType: z.enum(WICKET_TYPES).nullable().optional(),
  dismissedPlayer: z.string().trim().nullable().optional(),
  commentary: z.string().nullable().optional(),
  rawPayload: z.unknown().optional(),
});

export type ExternalDeliveryInput = z.infer<typeof externalDeliverySchema>;

export const externalInningsSnapshotSchema = z.object({
  inningsNumber: z.number().int().min(1).max(2),
  battingTeam: z.string().trim().min(1),
  bowlingTeam: z.string().trim().min(1),
  runs: z.number().int().min(0),
  wickets: z.number().int().min(0).max(10),
  legalBalls: z.number().int().min(0),
  isCompleted: z.boolean().default(false),
  battingCard: z
    .array(
      z.object({
        name: z.string().trim().min(1),
        runs: z.number().int().min(0),
        ballsFaced: z.number().int().min(0),
        fours: z.number().int().min(0).default(0),
        sixes: z.number().int().min(0).default(0),
        isOut: z.boolean().default(false),
        dismissalText: z.string().nullable().optional(),
      }),
    )
    .optional(),
  bowlingCard: z
    .array(
      z.object({
        name: z.string().trim().min(1),
        bowlingBalls: z.number().int().min(0),
        runsConceded: z.number().int().min(0),
        wicketsTaken: z.number().int().min(0),
      }),
    )
    .optional(),
});

export type ExternalInningsSnapshot = z.infer<typeof externalInningsSnapshotSchema>;

export const externalIngestSchema = z.object({
  source: z.enum(MATCH_SOURCES),
  externalId: z.string().trim().min(1),
  title: z.string().trim().min(3).max(160),
  teamA: z.string().trim().min(2).max(80),
  teamB: z.string().trim().min(2).max(80),
  status: z.enum(MATCH_STATUSES),
  statusNote: z.string().trim().max(200).nullable().optional(),
  tournament: z.string().trim().max(120).nullable().optional(),
  venue: z.string().trim().max(160).nullable().optional(),
  tossWinner: z.string().trim().max(80).nullable().optional(),
  tossChoice: z.string().trim().max(20).nullable().optional(),
  matchDate: z.string().nullable().optional(),
  resultText: z.string().trim().max(200).nullable().optional(),
  bbbAvailable: z.boolean().default(false),
  oversLimit: z.number().int().min(1).max(90).default(20),
  inningsSnapshots: z.array(externalInningsSnapshotSchema).default([]),
  deliveries: z.array(externalDeliverySchema).default([]),
  syncCursor: z.string().nullable().optional(),
});

export type ExternalIngestInput = z.infer<typeof externalIngestSchema>;

export interface InningsSummaryDto {
  inningsNumber: number;
  battingTeam: string;
  bowlingTeam: string;
  runs: number;
  wickets: number;
  overs: string;
  runRate: number;
  isCompleted: boolean;
  targetRuns: number | null;
}

export interface MatchSummaryDto {
  id: string;
  title: string;
  teamA: string;
  teamB: string;
  status: MatchStatus;
  source: MatchSource;
  tournament: string | null;
  venue: string | null;
  oversLimit: number;
  maxWickets: number;
  currentInnings: number;
  winner: string | null;
  resultText: string | null;
  simStatus: SimStatus;
  simIntervalMs: number;
  syncEnabled: boolean;
  lastSyncedAt: string | null;
  syncError: string | null;
  statusNote: string | null;
  tossWinner: string | null;
  tossChoice: string | null;
  matchDate: string | null;
  bbbAvailable: boolean;
  innings: InningsSummaryDto[];
}

export interface BatterStatDto {
  name: string;
  team: string;
  battingOrder: number;
  runs: number;
  ballsFaced: number;
  fours: number;
  sixes: number;
  isOut: boolean;
  dismissalText: string | null;
  strikeRate: number;
}

export interface BowlerStatDto {
  name: string;
  team: string;
  overs: string;
  runsConceded: number;
  wicketsTaken: number;
  economy: number;
}

export interface BallEventDto {
  id: string;
  matchId: string;
  inningsId: string;
  seq: number;
  over: number;
  ballInOver: number;
  batter: string;
  nonStriker: string | null;
  bowler: string;
  runs: number;
  extraRuns: number;
  totalRuns: number;
  extraType: ExtraType | null;
  isWicket: boolean;
  wicketType: WicketType | null;
  dismissedPlayer: string | null;
  isLegal: boolean;
  commentary: string | null;
  createdAt: string;
}

export interface InningsDetailDto extends InningsSummaryDto {
  id: string;
  extrasTotal: number;
  wides: number;
  noBalls: number;
  byes: number;
  legByes: number;
  strikerName: string | null;
  nonStrikerName: string | null;
  bowlerName: string | null;
  battingCard: BatterStatDto[];
  bowlingCard: BowlerStatDto[];
}

export interface MatchDetailDto extends Omit<MatchSummaryDto, 'innings'> {
  innings: InningsDetailDto[];
  recentBalls: BallEventDto[];
}

export interface MatchListResponse {
  matches: MatchSummaryDto[];
}

export interface MatchDetailResponse {
  match: MatchDetailDto;
}

export interface BallsResponse {
  balls: BallEventDto[];
}

export interface SimulateResponse {
  match: MatchDetailDto;
  lastBall?: BallEventDto;
}
