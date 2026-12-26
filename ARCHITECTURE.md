# Krikbuzz Live — Architecture

## 1. System Overview

Krikbuzz Live is a TypeScript `pnpm` monorepo split into four runtime services and one shared contract package:

```mermaid
flowchart LR
  User["Mobile / Desktop Browser\n(React + TanStack Query + PWA)"] -->|REST / Auth / Ask / Predict / Chat| API["apps/api\n(Express + Prisma + Simulator)"]
  User -->|WS /ws?matchId=id&since=seq| RT["apps/realtime\n(ws WebSocket Hub)"]
  API -->|Persist Balls, Predictions, Chat, AI| DB[("PostgreSQL\n(Prisma ORM)")]
  RT -->|Replay missed balls since seq| DB
  API -->|Publish ball/chat/AI events| Redis[("Redis Pub/Sub\n(Optional, HTTP fallback)")]
  Redis -->|Fan-out to all WS instances| RT
  Worker["apps/worker\n(CricketData.org Sync)"] -->|Normalized Match & Balls| API
```

---

## 2. Data Model (PostgreSQL + Prisma)

Core tables in `apps/api/prisma/schema.prisma`:
- **`User`**: `id`, `email` (unique), `passwordHash` (Argon2id), `name`, `role` (`fan` | `admin`), `isMuted`, `isBanned`.
- **`Match`**: `id` (`"demo"` for always-live demo), `title`, `teamA`, `teamB`, `status` (`upcoming` | `live` | `completed`), `source` (`SIMULATOR` | `CRICKET_DATA`), `nextSeq` (monotonic ball sequence counter), `simStatus`, `simIntervalMs`.
- **`Innings`**: Per-match innings state (`runs`, `wickets`, `legalBalls`, `targetRuns`, `strikerName`, `nonStrikerName`, `bowlerName`, `isCompleted`).
- **`MatchPlayer`**: Per-match batting & bowling scorecard rows (`runs`, `ballsFaced`, `fours`, `sixes`, `overs`, `runsConceded`, `wicketsTaken`).
- **`Ball`**: Persisted delivery with unique `(matchId, seq)` and optional `externalEventId` for idempotent provider ingestion.
- **`Prediction`**: Unique `(userId, matchId, inningsNumber, over)` enforcing 1 prediction per fan per over, scored atomically (`10` exact, `3` adjacent, `0` miss) when an over completes.
- **`ChatMessage`**: Persisted room messages with cursor pagination and moderation state.
- **`AiCommentary`, `AiSummary`, `AiUsageLog`**: Persisted AI outputs (deduped by `(matchId, ballSeq)` / `(matchId, summaryType, inningsNumber)`) and token usage telemetry.

---

## 3. Key Engineering Trade-offs & Walkthrough Design

### A. How a Reconnecting Fan Gets Missed Balls Without Duplicates
1. Every committed delivery in PostgreSQL receives a strictly increasing integer `seq` under a row-level transaction (`Match.nextSeq`).
2. The client tracks `lastSeq` in `useMatchSocket` (initialized from `GET /api/matches/:id` or `GET /api/matches/:id/balls?since=<seq>`).
3. On reconnect, the client connects to `/ws?matchId=<id>&since=<lastSeq>`.
4. `apps/realtime` queries PostgreSQL for `Ball` rows where `matchId = id AND seq > since` ordered by `seq ASC`, streams each as `{ "type": "ball", "seq": ... }`, and then emits `sync_complete`.
5. Live Redis/HTTP broadcasts arriving concurrently are deduplicated client-side using a `seenSeq` `Set` and only update the UI for `seq > lastSeq`. If a gap > 200 balls occurs (`truncated: true`), the frontend fetches a fresh match snapshot via REST.

### B. How We Stop AI From Inventing Stats
1. **Context Isolation**: `POST /api/matches/:id/ask` serializes only verified PostgreSQL state (current innings score, overs, run rate, target, `MatchPlayer` batting/bowling tables, and recent `Ball` rows) into the prompt context.
2. **Strict Grounding Prompt & Injection Guard**: User questions are sanitized against prompt-injection overrides, and the system prompt instructs Gemini to cite only numbers present in the supplied match context and explicitly refuse questions whose answers are absent.
3. **Traceability**: Responses return `groundedAtSeq` and a clear disclaimer separating factual statistics from analytical interpretation.
4. **Non-Blocking Commentary**: Ball-by-ball commentary runs asynchronously via an RPM-paced queue after the ball is already persisted and broadcast, so AI latency or outages never block the live scoreboard.

### C. What Breaks First at 100,000 Fans (and Mitigation)
1. **First Bottleneck — Single-Node WebSocket Connections & File Descriptors**: One Node `ws` process cannot comfortably hold 100k TLS/WS sockets or fan out JSON frames under `< 1s` on a single event loop.
   - **Mitigation**: Scale `apps/realtime` horizontally behind a load balancer using the built-in **Redis Pub/Sub** adapter (`REDIS_URL`), so `apps/api` publishes once and N realtime instances fan out to their local room subsets.
2. **Second Bottleneck — Reconnect Replay Thundering Herd on PostgreSQL**: If 50k fans drop and reconnect simultaneously, `Ball` replay queries (`seq > since`) hit PostgreSQL at once.
   - **Mitigation**: Cache the latest `N` serialized ball events per live match in Redis (or serve `GET /api/matches/:id/balls` with short CDN/Redis caching) and use PgBouncer connection pooling.
3. **Third Bottleneck — Hot-Row Contention on `Match` / `Prediction` Writes**: Concurrent predictions/chat bursts at over boundaries compete for DB connections.
   - **Mitigation**: Keep `LocalRuleModerator` and Redis-backed rate limiting in front of PostgreSQL, and batch/index leaderboard queries (`userId`, `matchId`).
