import type {
  ChatHistoryResponse,
  ChatMessageDto,
  ModerateChatInput,
} from '@krikbuzz/shared';
import { getChatModerator } from '../chat/moderator.js';
import { ChatRateLimiter, DuplicateMessageGuard } from '../chat/rateLimiter.js';
import { broadcastWsMessage } from '../lib/broadcast.js';
import { prisma } from '../lib/prisma.js';
import { AppError } from '../middleware/errorHandler.js';

export const chatRateLimiter = new ChatRateLimiter(5, 10_000);
export const duplicateMessageGuard = new DuplicateMessageGuard(15_000);

function mapChatToDto(row: {
  id: string;
  matchId: string;
  userId: string;
  text: string;
  createdAt: Date;
  user: { name: string; role: 'fan' | 'admin' };
}): ChatMessageDto {
  return {
    id: row.id,
    matchId: row.matchId,
    userId: row.userId,
    userName: row.user.name,
    userRole: row.user.role,
    text: row.text,
    createdAt: row.createdAt.toISOString(),
  };
}

export async function getChatHistory(
  matchId: string,
  before?: string,
  limit = 30,
): Promise<ChatHistoryResponse> {
  const match = await prisma.match.findUnique({
    where: { id: matchId },
    select: { id: true, chatEnabled: true },
  });
  if (!match) {
    throw new AppError(404, 'MATCH_NOT_FOUND', 'Match not found');
  }

  let cursorFilter: { createdAt: Date; id: string } | null = null;
  if (before) {
    const cursorRow = await prisma.chatMessage.findFirst({
      where: { id: before, matchId },
      select: { createdAt: true, id: true },
    });
    if (cursorRow) {
      cursorFilter = cursorRow;
    }
  }

  const rows = await prisma.chatMessage.findMany({
    where: {
      matchId,
      isDeleted: false,
      ...(cursorFilter
        ? {
            OR: [
              { createdAt: { lt: cursorFilter.createdAt } },
              { createdAt: cursorFilter.createdAt, id: { lt: cursorFilter.id } },
            ],
          }
        : {}),
    },
    include: {
      user: { select: { name: true, role: true } },
    },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: limit + 1,
  });

  const hasMore = rows.length > limit;
  const pageRows = hasMore ? rows.slice(0, limit) : rows;
  const nextCursor = hasMore ? pageRows[pageRows.length - 1]!.id : null;

  return {
    messages: pageRows.slice().reverse().map(mapChatToDto),
    nextCursor,
    chatEnabled: match.chatEnabled,
  };
}

export async function sendChatMessage(
  userId: string,
  matchId: string,
  text: string,
): Promise<ChatMessageDto> {
  const match = await prisma.match.findUnique({
    where: { id: matchId },
    select: { id: true, chatEnabled: true },
  });
  if (!match) {
    throw new AppError(404, 'MATCH_NOT_FOUND', 'Match not found');
  }
  if (!match.chatEnabled) {
    throw new AppError(403, 'CHAT_DISABLED', 'Chat is currently disabled for this match');
  }

  const now = new Date();
  const activeModeration = await prisma.chatModeration.findFirst({
    where: {
      userId,
      OR: [{ matchId }, { matchId: null }],
      AND: [{ OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] }],
    },
    orderBy: { createdAt: 'desc' },
  });

  if (activeModeration) {
    throw new AppError(
      403,
      'USER_MODERATED',
      activeModeration.action === 'ban'
        ? 'You are banned from participating in chat'
        : 'You are temporarily muted from chat',
    );
  }

  if (!(await chatRateLimiter.consumeDistributed(userId))) {
    throw new AppError(
      429,
      'RATE_LIMITED',
      'Too many messages. Maximum 5 messages per 10 seconds allowed.',
    );
  }

  if (duplicateMessageGuard.isDuplicate(userId, matchId, text)) {
    throw new AppError(422, 'DUPLICATE_MESSAGE', 'Duplicate message detected');
  }

  const modResult = await getChatModerator().moderate(text);
  if (!modResult.allowed) {
    throw new AppError(422, 'MODERATION_BLOCKED', modResult.reason ?? 'Message blocked');
  }

  const created = await prisma.chatMessage.create({
    data: {
      matchId,
      userId,
      text,
    },
    include: {
      user: { select: { name: true, role: true } },
    },
  });

  const dto = mapChatToDto(created);
  void broadcastWsMessage({
    type: 'chat_message',
    matchId,
    message: dto,
  });

  return dto;
}

export async function deleteChatMessage(
  adminId: string,
  matchId: string,
  messageId: string,
): Promise<void> {
  const existing = await prisma.chatMessage.findFirst({
    where: { id: messageId, matchId },
    select: { id: true },
  });
  if (!existing) {
    throw new AppError(404, 'MESSAGE_NOT_FOUND', 'Chat message not found');
  }

  await prisma.chatMessage.update({
    where: { id: messageId },
    data: { isDeleted: true, deletedById: adminId },
  });

  void broadcastWsMessage({
    type: 'chat_message_deleted',
    matchId,
    messageId,
  });
}

export async function moderateChat(
  adminId: string,
  matchId: string,
  input: ModerateChatInput,
): Promise<{ ok: true }> {
  const match = await prisma.match.findUnique({
    where: { id: matchId },
    select: { id: true, chatEnabled: true },
  });
  if (!match) {
    throw new AppError(404, 'MATCH_NOT_FOUND', 'Match not found');
  }

  if (input.action === 'toggle_room') {
    const nextEnabled = input.chatEnabled ?? !match.chatEnabled;
    await prisma.match.update({
      where: { id: matchId },
      data: { chatEnabled: nextEnabled },
    });
    void broadcastWsMessage({
      type: 'chat_room_updated',
      matchId,
      chatEnabled: nextEnabled,
    });
    return { ok: true };
  }

  if (!input.userId) {
    throw new AppError(400, 'VALIDATION_ERROR', 'userId is required for user moderation');
  }

  if (input.action === 'unmute') {
    await prisma.chatModeration.deleteMany({
      where: { userId: input.userId, OR: [{ matchId }, { matchId: null }] },
    });
    void broadcastWsMessage({
      type: 'chat_moderation_updated',
      matchId,
      userId: input.userId,
      action: 'unmute',
    });
    return { ok: true };
  }

  const expiresAt =
    input.action === 'mute' && input.durationMinutes
      ? new Date(Date.now() + input.durationMinutes * 60_000)
      : null;

  await prisma.chatModeration.create({
    data: {
      matchId,
      userId: input.userId,
      action: input.action,
      reason: input.reason ?? null,
      expiresAt,
      createdById: adminId,
    },
  });

  void broadcastWsMessage({
    type: 'chat_moderation_updated',
    matchId,
    userId: input.userId,
    action: input.action,
  });

  return { ok: true };
}
