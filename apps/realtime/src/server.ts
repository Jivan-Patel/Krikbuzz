import http from 'node:http';
import {
  wsConnectQuerySchema,
  type WsBallEvent,
  type WsScoreboardSnapshot,
  type WsServerMessage,
} from '@krikbuzz/shared';
import { Redis } from 'ioredis';
import { WebSocket, WebSocketServer } from 'ws';
import { env } from './config/env.js';
import { logger } from './lib/logger.js';
import { prisma } from './lib/prisma.js';

interface AliveWebSocket extends WebSocket {
  isAlive?: boolean;
}

function formatOvers(legalBalls: number): string {
  return `${Math.floor(legalBalls / 6)}.${legalBalls % 6}`;
}

function calculateRunRate(runs: number, legalBalls: number): number {
  if (legalBalls <= 0) return 0;
  return Number(((runs * 6) / legalBalls).toFixed(2));
}

function sendJson(ws: WebSocket, message: WsServerMessage): void {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(message));
  }
}

export function createRealtimeServer() {
  const rooms = new Map<string, Set<AliveWebSocket>>();

  function addToRoom(matchId: string, ws: AliveWebSocket): void {
    let set = rooms.get(matchId);
    if (!set) {
      set = new Set();
      rooms.set(matchId, set);
    }
    set.add(ws);
  }

  function removeFromRoom(matchId: string, ws: AliveWebSocket): void {
    const set = rooms.get(matchId);
    if (!set) return;
    set.delete(ws);
    if (set.size === 0) {
      rooms.delete(matchId);
    }
  }

  function broadcastToMatch(event: WsServerMessage & { matchId: string }): number {
    const set = rooms.get(event.matchId);
    if (!set || set.size === 0) return 0;
    const payload = JSON.stringify(event);
    let delivered = 0;
    for (const client of set) {
      if (client.readyState === WebSocket.OPEN) {
        client.send(payload);
        delivered++;
      }
    }
    return delivered;
  }

  const httpServer = http.createServer((req, res) => {
    if (req.method === 'GET' && req.url === '/health') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ status: 'ok' }));
      return;
    }

    if (req.method === 'POST' && req.url === '/internal/broadcast') {
      const secret = req.headers['x-internal-secret'];
      if (secret !== env.INTERNAL_API_SECRET) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Unauthorized' }));
        return;
      }

      const chunks: Buffer[] = [];
      let totalSize = 0;
      req.on('data', (chunk: Buffer) => {
        totalSize += chunk.length;
        if (totalSize > 128 * 1024) {
          res.writeHead(413);
          res.end();
          req.destroy();
          return;
        }
        chunks.push(chunk);
      });
      req.on('end', () => {
        try {
          const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as WsServerMessage & {
            matchId?: string;
          };
          const allowedTypes = new Set([
            'ball',
            'over_completed',
            'leaderboard_updated',
            'chat_message',
            'chat_message_deleted',
            'chat_moderation_updated',
            'chat_room_updated',
            'ai_commentary_generated',
            'ai_summary_generated',
            'match_updated',
          ]);
          if (!body || !allowedTypes.has(body.type) || typeof body.matchId !== 'string') {
            res.writeHead(400, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ error: 'Invalid broadcast payload' }));
            return;
          }
          const delivered = broadcastToMatch(body as WsServerMessage & { matchId: string });
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ delivered }));
        } catch {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Malformed JSON' }));
        }
      });
      return;
    }

    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'Not found' }));
  });

  const wss = new WebSocketServer({
    server: httpServer,
    path: '/ws',
    maxPayload: 64 * 1024,
  });

  const heartbeatInterval = setInterval(() => {
    for (const client of wss.clients as Set<AliveWebSocket>) {
      if (client.isAlive === false) {
        client.terminate();
        continue;
      }
      client.isAlive = false;
      client.ping();
    }
  }, 30000);

  wss.on('close', () => {
    clearInterval(heartbeatInterval);
  });

  wss.on('connection', async (ws: AliveWebSocket, req) => {
    ws.isAlive = true;
    ws.on('pong', () => {
      ws.isAlive = true;
    });

    const url = new URL(req.url ?? '/ws', 'http://localhost');
    const parsed = wsConnectQuerySchema.safeParse({
      matchId: url.searchParams.get('matchId'),
      since: url.searchParams.get('since') ?? '0',
    });

    if (!parsed.success) {
      sendJson(ws, {
        type: 'error',
        code: 'INVALID_QUERY',
        message: 'matchId is required and since must be a non-negative integer',
      });
      ws.close(1008, 'Invalid subscription parameters');
      return;
    }

    const { matchId, since } = parsed.data;

    try {
      const match = await prisma.match.findUnique({
        where: { id: matchId },
        include: {
          innings: { orderBy: { inningsNumber: 'asc' } },
        },
      });

      if (!match) {
        sendJson(ws, {
          type: 'error',
          code: 'MATCH_NOT_FOUND',
          message: 'Match not found',
        });
        ws.close(1008, 'Match not found');
        return;
      }

      addToRoom(matchId, ws);
      ws.on('close', () => removeFromRoom(matchId, ws));
      ws.on('error', () => removeFromRoom(matchId, ws));

      // Replay missed ball events in ascending seq order
      const missedBalls = await prisma.ball.findMany({
        where: {
          matchId,
          seq: { gt: since },
        },
        orderBy: { seq: 'asc' },
        take: 200,
      });

      const activeInnings =
        match.innings.find((i) => i.inningsNumber === match.currentInnings) ??
        match.innings[match.innings.length - 1];

      const scoreboard: WsScoreboardSnapshot = {
        status: match.status,
        currentInnings: match.currentInnings,
        runs: activeInnings?.runs ?? 0,
        wickets: activeInnings?.wickets ?? 0,
        overs: formatOvers(activeInnings?.legalBalls ?? 0),
        runRate: calculateRunRate(activeInnings?.runs ?? 0, activeInnings?.legalBalls ?? 0),
        targetRuns: activeInnings?.targetRuns ?? null,
        strikerName: activeInnings?.strikerName ?? null,
        nonStrikerName: activeInnings?.nonStrikerName ?? null,
        bowlerName: activeInnings?.bowlerName ?? null,
        resultText: match.resultText,
      };

      let lastSeq = since;
      for (const ball of missedBalls) {
        const inn = match.innings.find((i) => i.id === ball.inningsId);
        const event: WsBallEvent = {
          type: 'ball',
          matchId,
          seq: ball.seq,
          inningsNumber: inn?.inningsNumber ?? match.currentInnings,
          ball: {
            id: ball.id,
            matchId: ball.matchId,
            inningsId: ball.inningsId,
            seq: ball.seq,
            over: ball.over,
            ballInOver: ball.ballInOver,
            batter: ball.batter,
            nonStriker: ball.nonStriker,
            bowler: ball.bowler,
            runs: ball.runs,
            extraRuns: ball.extraRuns,
            totalRuns: ball.totalRuns,
            extraType: ball.extraType,
            isWicket: ball.isWicket,
            wicketType: ball.wicketType,
            dismissedPlayer: ball.dismissedPlayer,
            isLegal: ball.isLegal,
            commentary: ball.commentary,
            createdAt: ball.createdAt.toISOString(),
          },
          scoreboard,
        };
        sendJson(ws, event);
        lastSeq = ball.seq;
      }

      sendJson(ws, {
        type: 'sync_complete',
        matchId,
        lastSeq,
        ...(missedBalls.length === 200 ? { truncated: true } : {}),
      });
    } catch {
      sendJson(ws, {
        type: 'error',
        code: 'INTERNAL_ERROR',
        message: 'Failed to initialize match subscription',
      });
      ws.close(1011, 'Internal server error');
    }
  });

  let redisSub: Redis | null = null;
  if (env.REDIS_URL && env.NODE_ENV !== 'test') {
    redisSub = new Redis(env.REDIS_URL, { maxRetriesPerRequest: 2 });
    void redisSub.psubscribe('krikbuzz:match:*');
    redisSub.on('pmessage', (_pattern: string, _channel: string, rawMsg: string) => {
      try {
        const parsed = JSON.parse(rawMsg) as WsServerMessage & { matchId?: string };
        if (parsed && typeof parsed.matchId === 'string') {
          broadcastToMatch(parsed as WsServerMessage & { matchId: string });
        }
      } catch (err) {
        logger.warn({ err: err instanceof Error ? err.message : 'Unknown' }, 'Invalid Redis WS msg');
      }
    });
  }

  return {
    httpServer,
    wss,
    broadcastToMatch,
    close: async () => {
      clearInterval(heartbeatInterval);
      if (redisSub) {
        await redisSub.quit();
        redisSub = null;
      }
      await new Promise<void>((resolve) => wss.close(() => resolve()));
      await new Promise<void>((resolve) => httpServer.close(() => resolve()));
    },
  };
}
