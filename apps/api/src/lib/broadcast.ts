import type { BallEventDto, MatchDetailDto, WsBallEvent, WsServerMessage } from '@krikbuzz/shared';
import { env } from '../config/env.js';
import { logger } from './logger.js';
import { getRedisClient } from './redis.js';

export async function broadcastWsMessage(payload: WsServerMessage): Promise<void> {
  if (env.NODE_ENV === 'test' && !process.env.REALTIME_TEST_URL) {
    return;
  }

  const redis = getRedisClient();
  if (redis && 'matchId' in payload && typeof payload.matchId === 'string') {
    try {
      await redis.publish(`krikbuzz:match:${payload.matchId}`, JSON.stringify(payload));
      return;
    } catch (err) {
      logger.warn(
        { err: err instanceof Error ? err.message : 'Unknown' },
        'Redis publish failed, falling back to HTTP broadcast',
      );
    }
  }

  const targetUrl = process.env.REALTIME_TEST_URL ?? env.REALTIME_URL;

  try {
    await fetch(`${targetUrl}/internal/broadcast`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-internal-secret': env.INTERNAL_API_SECRET,
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(1500),
    });
  } catch (err) {
    if (env.NODE_ENV !== 'test') {
      console.warn(
        'Realtime broadcast failed (delivery safely persisted):',
        err instanceof Error ? err.message : 'Unknown error',
      );
    }
  }
}

export async function broadcastBallEvent(
  ball: BallEventDto,
  match: MatchDetailDto,
): Promise<void> {
  const activeInnings =
    match.innings.find((i) => i.inningsNumber === match.currentInnings) ??
    match.innings[match.innings.length - 1];

  const payload: WsBallEvent = {
    type: 'ball',
    matchId: match.id,
    seq: ball.seq,
    inningsNumber: activeInnings?.inningsNumber ?? match.currentInnings,
    ball,
    scoreboard: {
      status: match.status,
      currentInnings: match.currentInnings,
      runs: activeInnings?.runs ?? 0,
      wickets: activeInnings?.wickets ?? 0,
      overs: activeInnings?.overs ?? '0.0',
      runRate: activeInnings?.runRate ?? 0,
      targetRuns: activeInnings?.targetRuns ?? null,
      strikerName: activeInnings?.strikerName ?? null,
      nonStrikerName: activeInnings?.nonStrikerName ?? null,
      bowlerName: activeInnings?.bowlerName ?? null,
      resultText: match.resultText,
    },
  };

  await broadcastWsMessage(payload);
}
