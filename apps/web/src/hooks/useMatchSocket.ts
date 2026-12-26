import { useQueryClient } from '@tanstack/react-query';
import type {
  BallEventDto,
  ChatHistoryResponse,
  MatchAiResponse,
  MatchDetailResponse,
  WsScoreboardSnapshot,
  WsServerMessage,
} from '@krikbuzz/shared';
import { useEffect, useRef, useState } from 'react';
import { api } from '../lib/api';
import { resolveWsBaseUrl } from '../lib/url';

export type WsConnectionStatus =
  | 'idle'
  | 'connecting'
  | 'connected'
  | 'reconnecting'
  | 'disconnected';

const WS_BASE_URL = resolveWsBaseUrl();

function mergeBallsOrdered(existing: BallEventDto[], incoming: BallEventDto[]): BallEventDto[] {
  const bySeq = new Map<number, BallEventDto>();
  for (const b of existing) {
    bySeq.set(b.seq, b);
  }
  for (const b of incoming) {
    bySeq.set(b.seq, b);
  }
  return Array.from(bySeq.values())
    .sort((a, b) => a.seq - b.seq)
    .slice(-30);
}

export function useMatchSocket(
  matchId: string | undefined,
  enabled: boolean,
  initialLastSeq: number,
  onWicket?: (ball: BallEventDto) => void,
): WsConnectionStatus {
  const queryClient = useQueryClient();
  const [status, setStatus] = useState<WsConnectionStatus>('idle');
  const prevMatchIdRef = useRef<string | undefined>(matchId);
  const lastSeqRef = useRef<number>(initialLastSeq);
  const retryCountRef = useRef<number>(0);
  const onWicketRef = useRef(onWicket);
  onWicketRef.current = onWicket;

  // Reset sequence and retry state immediately when matchId changes
  if (prevMatchIdRef.current !== matchId) {
    prevMatchIdRef.current = matchId;
    lastSeqRef.current = initialLastSeq;
    retryCountRef.current = 0;
  }

  useEffect(() => {
    if (initialLastSeq > lastSeqRef.current) {
      lastSeqRef.current = initialLastSeq;
    }
  }, [initialLastSeq]);

  useEffect(() => {
    if (!matchId || !enabled) {
      setStatus('idle');
      return;
    }

    retryCountRef.current = 0;
    let cancelled = false;
    let socket: WebSocket | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;

    const applyBallToQuery = (
      ball: BallEventDto,
      scoreboard?: WsScoreboardSnapshot,
      inningsNumber?: number,
    ) => {
      queryClient.setQueryData<MatchDetailResponse>(['match', matchId], (prev) => {
        if (!prev) return prev;
        const prevMatch = prev.match;
        const updatedBalls = mergeBallsOrdered(prevMatch.recentBalls, [ball]);

        const updatedInnings =
          scoreboard && inningsNumber !== undefined
            ? prevMatch.innings.map((inn) =>
                inn.inningsNumber === inningsNumber
                  ? {
                      ...inn,
                      runs: scoreboard.runs,
                      wickets: scoreboard.wickets,
                      overs: scoreboard.overs,
                      runRate: scoreboard.runRate,
                      targetRuns: scoreboard.targetRuns,
                      strikerName: scoreboard.strikerName,
                      nonStrikerName: scoreboard.nonStrikerName,
                      bowlerName: scoreboard.bowlerName,
                    }
                  : inn,
              )
            : prevMatch.innings;

        return {
          match: {
            ...prevMatch,
            ...(scoreboard
              ? {
                  status: scoreboard.status,
                  currentInnings: scoreboard.currentInnings,
                  resultText: scoreboard.resultText,
                }
              : {}),
            innings: updatedInnings,
            recentBalls: updatedBalls,
          },
        };
      });
    };

    const connect = () => {
      if (cancelled) return;
      setStatus(retryCountRef.current > 0 ? 'reconnecting' : 'connecting');

      const url = `${WS_BASE_URL}/ws?matchId=${encodeURIComponent(matchId)}&since=${lastSeqRef.current}`;
      socket = new WebSocket(url);

      socket.onopen = () => {
        if (cancelled) return;
        retryCountRef.current = 0;
        setStatus('connected');
      };

      socket.onmessage = (msgEvent) => {
        if (cancelled) return;
        try {
          const data = JSON.parse(String(msgEvent.data)) as WsServerMessage;
          if (data.type === 'over_completed' || data.type === 'leaderboard_updated') {
            void queryClient.invalidateQueries({ queryKey: ['match', matchId, 'leaderboard'] });
            void queryClient.invalidateQueries({
              queryKey: ['match', matchId, 'predictions', 'me'],
            });
            return;
          }
          if (data.type === 'chat_message') {
            queryClient.setQueryData<ChatHistoryResponse>(['match', matchId, 'chat'], (prev) => {
              if (!prev) return prev;
              if (prev.messages.some((m) => m.id === data.message.id)) return prev;
              return { ...prev, messages: [...prev.messages, data.message] };
            });
            return;
          }
          if (data.type === 'chat_message_deleted') {
            queryClient.setQueryData<ChatHistoryResponse>(['match', matchId, 'chat'], (prev) => {
              if (!prev) return prev;
              return {
                ...prev,
                messages: prev.messages.filter((m) => m.id !== data.messageId),
              };
            });
            return;
          }
          if (data.type === 'chat_room_updated') {
            queryClient.setQueryData<ChatHistoryResponse>(['match', matchId, 'chat'], (prev) =>
              prev ? { ...prev, chatEnabled: data.chatEnabled } : prev,
            );
            return;
          }
          if (data.type === 'ai_commentary_generated') {
            queryClient.setQueryData<MatchAiResponse>(['match', matchId, 'ai'], (prev) => {
              if (!prev) return prev;
              if (prev.commentaries.some((c) => c.ballSeq === data.ballSeq)) return prev;
              return {
                ...prev,
                commentaries: [
                  ...prev.commentaries,
                  {
                    id: `ws-${data.ballSeq}`,
                    matchId,
                    ballSeq: data.ballSeq,
                    text: data.text,
                    model: data.model,
                    createdAt: new Date().toISOString(),
                  },
                ],
              };
            });
            return;
          }
          if (data.type === 'ai_summary_generated' || data.type === 'match_updated') {
            if (data.type === 'ai_summary_generated') {
              void queryClient.invalidateQueries({ queryKey: ['match', matchId, 'ai'] });
            } else {
              void queryClient.invalidateQueries({ queryKey: ['match', matchId] });
              void queryClient.invalidateQueries({ queryKey: ['match', matchId, 'predictions', 'me'] });
              void queryClient.invalidateQueries({ queryKey: ['match', matchId, 'ai'] });
            }
            return;
          }
          if (data.type === 'sync_complete') {
            if (data.lastSeq > lastSeqRef.current) {
              lastSeqRef.current = data.lastSeq;
            }
            if (data.truncated) {
              void queryClient.invalidateQueries({ queryKey: ['match', matchId] });
            }
            return;
          }
          if (data.type !== 'ball') return;

          // Ignore duplicate or already-applied deliveries
          if (data.seq <= lastSeqRef.current) {
            return;
          }

          if (data.seq > lastSeqRef.current + 1) {
            const gapSince = lastSeqRef.current;
            void api
              .getBalls(matchId, gapSince)
              .then(({ balls }) => {
                if (cancelled) return;
                const ordered = balls
                  .filter((b) => b.seq > gapSince && b.seq < data.seq)
                  .sort((a, b) => a.seq - b.seq);
                if (ordered.length > 0) {
                  queryClient.setQueryData<MatchDetailResponse>(['match', matchId], (prev) => {
                    if (!prev) return prev;
                    return {
                      match: {
                        ...prev.match,
                        recentBalls: mergeBallsOrdered(prev.match.recentBalls, ordered),
                      },
                    };
                  });
                }
                void queryClient.invalidateQueries({ queryKey: ['match', matchId] });
              })
              .catch(() => {
                void queryClient.invalidateQueries({ queryKey: ['match', matchId] });
              });
          }

          lastSeqRef.current = data.seq;

          applyBallToQuery(data.ball, data.scoreboard, data.inningsNumber);

          if (data.ball.isWicket) {
            try {
              onWicketRef.current?.(data.ball);
            } catch {
              // Notification errors must never stop a ball from rendering
            }
          }

          // Refresh full scorecard when an over or match completes
          if (data.ball.ballInOver === 6 || data.scoreboard.status === 'completed') {
            void queryClient.invalidateQueries({ queryKey: ['match', matchId] });
          }
        } catch {
          // Ignore malformed frames
        }
      };

      socket.onclose = () => {
        if (cancelled) return;
        const delayMs = Math.min(15000, 1000 * 2 ** retryCountRef.current);
        retryCountRef.current += 1;
        setStatus(retryCountRef.current > 1 ? 'disconnected' : 'reconnecting');
        reconnectTimer = setTimeout(connect, delayMs);
      };

      socket.onerror = () => {
        socket?.close();
      };
    };

    connect();

    return () => {
      cancelled = true;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      socket?.close();
    };
  }, [matchId, enabled, queryClient]);

  return status;
}
