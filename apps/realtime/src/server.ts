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

interface ClientSyncState {
  replaying: boolean;
  buffer: Array<WsServerMessage & { matchId: string }>;
}

const REPLAY_PAGE_SIZE = 200;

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
  const syncStates = new WeakMap<AliveWebSocket, ClientSyncState>();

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
      const state = syncStates.get(client);
      if (state?.replaying) {
        state.buffer.push(event);
        delivered++;
        continue;
      }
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
          innings: { orderBy: [{ loopNumber: 'asc' }, { inningsNumber: 'asc' }] },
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

      const syncState: ClientSyncState = { replaying: true, buffer: [] };
      syncStates.set(ws, syncState);
      addToRoom(matchId, ws);
      ws.on('close', () => removeFromRoom(matchId, ws));
      ws.on('error', () => removeFromRoom(matchId, ws));

      // Track cumulative (runs, wickets, legalBalls) per inningsId so every replayed ball
      // carries its own historical scoreboard rather than the current live scoreboard.
      const inningsProgress = new Map<
        string,
        { runs: number; wickets: number; legalBalls: number }
      >();

      async function getInningsProgress(inningsId: string) {
        let prog = inningsProgress.get(inningsId);
        if (prog) return prog;

        if (since > 0) {
          const prior = await prisma.ball.findMany({
            where: { matchId, inningsId, seq: { lte: since } },
            select: { totalRuns: true, isWicket: true, isLegal: true },
          });
          prog = {
            runs: prior.reduce((acc, b) => acc + b.totalRuns, 0),
            wickets: prior.reduce((acc, b) => acc + (b.isWicket ? 1 : 0), 0),
            legalBalls: prior.reduce((acc, b) => acc + (b.isLegal ? 1 : 0), 0),
          };
        } else {
          prog = { runs: 0, wickets: 0, legalBalls: 0 };
        }
        inningsProgress.set(inningsId, prog);
        return prog;
      }

      // Page through all missed balls until caught up
      let cursorSeq = since;
      let lastSeq = since;

      while (true) {
        const page = await prisma.ball.findMany({
          where: {
            matchId,
            seq: { gt: cursorSeq },
          },
          orderBy: { seq: 'asc' },
          take: REPLAY_PAGE_SIZE,
        });

        if (page.length === 0) break;

        for (const ball of page) {
          const inn = match.innings.find((i) => i.id === ball.inningsId);
          const prog = await getInningsProgress(ball.inningsId);
          prog.runs += ball.totalRuns;
          if (ball.isWicket) prog.wickets += 1;
          if (ball.isLegal) prog.legalBalls += 1;

          const inningsNumber = inn?.inningsNumber ?? match.currentInnings;
          const isFinalMatchBall =
            match.status === 'completed' && ball.seq >= match.nextSeq - 1;

          const scoreboard: WsScoreboardSnapshot = {
            status: isFinalMatchBall ? match.status : 'live',
            currentInnings: inningsNumber,
            runs: prog.runs,
            wickets: prog.wickets,
            overs: formatOvers(prog.legalBalls),
            runRate: calculateRunRate(prog.runs, prog.legalBalls),
            targetRuns: inn?.targetRuns ?? null,
            strikerName: ball.batter,
            nonStrikerName: ball.nonStriker,
            bowlerName: ball.bowler,
            resultText: isFinalMatchBall ? match.resultText : null,
          };

          const event: WsBallEvent = {
            type: 'ball',
            matchId,
            seq: ball.seq,
            inningsNumber,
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
          cursorSeq = ball.seq;
          lastSeq = ball.seq;
        }

        if (page.length < REPLAY_PAGE_SIZE) break;
      }

      // Flush buffered live events that arrived mid-replay, deduplicated and ordered by seq
      const bufferedBalls = syncState.buffer
        .filter((e): e is WsBallEvent => e.type === 'ball')
        .sort((a, b) => a.seq - b.seq);
      const bufferedOthers = syncState.buffer.filter((e) => e.type !== 'ball');

      for (const ballEvent of bufferedBalls) {
        if (ballEvent.seq <= lastSeq) continue;
        sendJson(ws, ballEvent);
        lastSeq = ballEvent.seq;
      }
      for (const otherEvent of bufferedOthers) {
        sendJson(ws, otherEvent);
      }

      syncState.buffer = [];
      syncState.replaying = false;

      sendJson(ws, {
        type: 'sync_complete',
        matchId,
        lastSeq,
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
