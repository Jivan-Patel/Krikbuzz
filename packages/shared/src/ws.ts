import { z } from 'zod';
import type { AiSummaryType } from './ai.js';
import type { ChatMessageDto } from './chat.js';
import type { BallEventDto, MatchStatus } from './match.js';
import type { PredictionBucket } from './prediction.js';

export const wsConnectQuerySchema = z.object({
  matchId: z.string().trim().min(1, 'matchId is required'),
  since: z.coerce.number().int().min(0).default(0),
});

export interface WsScoreboardSnapshot {
  status: MatchStatus;
  currentInnings: number;
  runs: number;
  wickets: number;
  overs: string;
  runRate: number;
  targetRuns: number | null;
  strikerName: string | null;
  nonStrikerName: string | null;
  bowlerName: string | null;
  resultText: string | null;
}

export interface WsBallEvent {
  type: 'ball';
  matchId: string;
  seq: number;
  inningsNumber: number;
  ball: BallEventDto;
  scoreboard: WsScoreboardSnapshot;
}

export interface WsSyncCompleteEvent {
  type: 'sync_complete';
  matchId: string;
  lastSeq: number;
  truncated?: boolean;
}

export interface WsOverCompletedEvent {
  type: 'over_completed';
  matchId: string;
  inningsNumber: number;
  over: number;
  actualRuns: number;
  actualBucket: PredictionBucket;
}

export interface WsLeaderboardUpdatedEvent {
  type: 'leaderboard_updated';
  matchId: string;
  inningsNumber: number;
  over: number;
}

export interface WsChatMessageEvent {
  type: 'chat_message';
  matchId: string;
  message: ChatMessageDto;
}

export interface WsChatMessageDeletedEvent {
  type: 'chat_message_deleted';
  matchId: string;
  messageId: string;
}

export interface WsChatModerationUpdatedEvent {
  type: 'chat_moderation_updated';
  matchId: string;
  userId: string;
  action: 'mute' | 'ban' | 'unmute';
}

export interface WsChatRoomUpdatedEvent {
  type: 'chat_room_updated';
  matchId: string;
  chatEnabled: boolean;
}

export interface WsAiCommentaryGeneratedEvent {
  type: 'ai_commentary_generated';
  matchId: string;
  ballSeq: number;
  text: string;
  model: string;
}

export interface WsAiSummaryGeneratedEvent {
  type: 'ai_summary_generated';
  matchId: string;
  summaryType: AiSummaryType;
  inningsNumber: number | null;
  summary: string;
  highlights: string[];
  model: string;
}

export interface WsMatchUpdatedEvent {
  type: 'match_updated';
  matchId: string;
  status: MatchStatus;
}

export interface WsErrorEvent {
  type: 'error';
  code: string;
  message: string;
}

export type WsServerMessage =
  | WsBallEvent
  | WsSyncCompleteEvent
  | WsOverCompletedEvent
  | WsLeaderboardUpdatedEvent
  | WsChatMessageEvent
  | WsChatMessageDeletedEvent
  | WsChatModerationUpdatedEvent
  | WsChatRoomUpdatedEvent
  | WsAiCommentaryGeneratedEvent
  | WsAiSummaryGeneratedEvent
  | WsMatchUpdatedEvent
  | WsErrorEvent;
