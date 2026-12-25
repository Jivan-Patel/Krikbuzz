import { useQueryClient } from '@tanstack/react-query';
import type {
  BallEventDto,
  ChatHistoryResponse,
  MatchAiResponse,
  MatchDetailResponse,
  WsServerMessage,
} from '@krikbuzz/shared';
import { useEffect, useRef, useState } from 'react';
import { api } from '../lib/api';

export type WsConnectionStatus =
  | 'idle'
  | 'connecting'
  | 'connected'
  | 'reconnecting'
  | 'disconnected';

const WS_BASE_URL = import.meta.env.VITE_WS_URL ?? 'ws://localhost:4001';

export function useMatchSocket(
  matchId: string | undefined,
  enabled: boolean,
  initialLastSeq: number,
  onWicket?: (ball: BallEventDto) => void,
): WsConnectionStatus {
  const queryClient = useQueryClient();
  const [status, setStatus] = useState<WsConnectionStatus>('idle');
  const lastSeqRef = useRef<number>(initialLastSeq);
  const retryCountRef = useRef<number>(0);
  const onWicketRef = useRef(onWicket);
  onWicketRef.current = onWicket;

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

    let cancelled = false;
    let socket: WebSocket | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;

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
            }
            return;
          }
          if (data.type === 'sync_complete') {
            if (data.lastSeq > lastSeqRef.current) {
              lastSeqRef.current = data.lastSeq;
            }
            if (data.truncated) {
              // More than 200 missed balls: fetch authoritative snapshot via REST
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
            // Sequence gap detected: reconcile via REST
            void api.getBalls(matchId, lastSeqRef.current).then(() => {
              void queryClient.invalidateQueries({ queryKey: ['match', matchId] });
            });
          }

          lastSeqRef.current = data.seq;

          if (data.ball.isWicket) {
            onWicketRef.current?.(data.ball);
          }

          queryClient.setQueryData<MatchDetailResponse>(['match', matchId], (prev) => {
            if (!prev) return prev;
            const prevMatch = prev.match;
            const exists = prevMatch.recentBalls.some((b) => b.seq === data.seq);
            const updatedBalls = exists
              ? prevMatch.recentBalls
              : [...prevMatch.recentBalls, data.ball].slice(-30);

            const updatedInnings = prevMatch.innings.map((inn) =>
              inn.inningsNumber === data.inningsNumber
                ? {
                    ...inn,
                    runs: data.scoreboard.runs,
                    wickets: data.scoreboard.wickets,
                    overs: data.scoreboard.overs,
                    runRate: data.scoreboard.runRate,
                    targetRuns: data.scoreboard.targetRuns,
                    strikerName: data.scoreboard.strikerName,
                    nonStrikerName: data.scoreboard.nonStrikerName,
                    bowlerName: data.scoreboard.bowlerName,
                  }
                : inn,
            );

            return {
              match: {
                ...prevMatch,
                status: data.scoreboard.status,
                currentInnings: data.scoreboard.currentInnings,
                resultText: data.scoreboard.resultText,
                innings: updatedInnings,
                recentBalls: updatedBalls,
              },
            };
          });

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
