import { z } from 'zod';

export const PREDICTION_BUCKETS = ['0-5', '6-10', '11+'] as const;
export type PredictionBucket = (typeof PREDICTION_BUCKETS)[number];

export const PREDICTION_STATUSES = ['pending', 'evaluated', 'void'] as const;
export type PredictionStatus = (typeof PREDICTION_STATUSES)[number];

export const submitPredictionSchema = z.object({
  innings: z.number().int().min(1).max(2),
  over: z.number().int().min(0).max(49),
  bucket: z.enum(PREDICTION_BUCKETS),
});

export type SubmitPredictionInput = z.infer<typeof submitPredictionSchema>;

export const paginationQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});

export interface PredictionDto {
  id: string;
  userId: string;
  matchId: string;
  matchTitle?: string;
  inningsNumber: number;
  over: number;
  bucket: PredictionBucket;
  status: PredictionStatus;
  actualRuns: number | null;
  pointsAwarded: number;
  isExact: boolean;
  createdAt: string;
  evaluatedAt: string | null;
}

export interface SubmitPredictionResponse {
  prediction: PredictionDto;
}

export interface MyPredictionsResponse {
  predictions: PredictionDto[];
  page?: number;
  total?: number;
}

export interface LeaderboardEntryDto {
  rank: number;
  userId: string;
  name: string;
  totalPoints: number;
  totalPredictions: number;
  exactCount: number;
  adjacentCount: number;
  accuracy: number;
}

export interface LeaderboardResponse {
  entries: LeaderboardEntryDto[];
  page: number;
  limit: number;
  total: number;
  currentUserEntry?: LeaderboardEntryDto | null;
}
