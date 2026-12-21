import { z } from 'zod';

export const AI_SUMMARY_TYPES = ['innings', 'match'] as const;
export type AiSummaryType = (typeof AI_SUMMARY_TYPES)[number];

export const askMatchSchema = z.object({
  question: z
    .string()
    .trim()
    .min(3, 'Question must be at least 3 characters')
    .max(300, 'Question must be at most 300 characters'),
});

export type AskMatchInput = z.infer<typeof askMatchSchema>;

export interface AiCommentaryDto {
  id: string;
  matchId: string;
  ballSeq: number;
  text: string;
  model: string;
  createdAt: string;
}

export interface AiSummaryDto {
  id: string;
  matchId: string;
  summaryType: AiSummaryType;
  inningsNumber: number | null;
  summary: string;
  highlights: string[];
  model: string;
  createdAt: string;
}

export interface MatchAiResponse {
  commentaries: AiCommentaryDto[];
  summaries: AiSummaryDto[];
}

export interface AskMatchResponse {
  answer: string;
  groundedAtSeq: number;
  model: string;
  disclaimer: string;
}
