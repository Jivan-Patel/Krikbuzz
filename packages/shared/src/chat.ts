import { z } from 'zod';
import type { UserRole } from './auth.js';

export const CHAT_MODERATION_ACTIONS = ['mute', 'ban'] as const;
export type ChatModerationAction = (typeof CHAT_MODERATION_ACTIONS)[number];

function stripControlChars(val: string): string {
  return [...val]
    .filter((ch) => {
      const code = ch.charCodeAt(0);
      return code >= 32 && code !== 127;
    })
    .join('')
    .trim();
}

export const sendChatSchema = z.object({
  text: z
    .string()
    .transform(stripControlChars)
    .pipe(
      z
        .string()
        .min(1, 'Message cannot be empty')
        .max(300, 'Message must be at most 300 characters'),
    ),
});

export type SendChatInput = z.infer<typeof sendChatSchema>;

export const chatQuerySchema = z.object({
  before: z.string().trim().min(1).optional(),
  limit: z.coerce.number().int().min(1).max(50).default(30),
});

export const moderateChatSchema = z.object({
  userId: z.string().trim().min(1).optional(),
  action: z.enum(['mute', 'ban', 'unmute', 'toggle_room']),
  reason: z.string().trim().max(200).optional(),
  durationMinutes: z.number().int().min(1).max(1440).optional(),
  chatEnabled: z.boolean().optional(),
});

export type ModerateChatInput = z.infer<typeof moderateChatSchema>;

export interface ChatMessageDto {
  id: string;
  matchId: string;
  userId: string;
  userName: string;
  userRole: UserRole;
  text: string;
  createdAt: string;
}

export interface ChatHistoryResponse {
  messages: ChatMessageDto[];
  nextCursor: string | null;
  chatEnabled: boolean;
}

export interface SendChatResponse {
  message: ChatMessageDto;
}
