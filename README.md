# Krikbuzz Live

A full-stack, mobile-first real-time cricket match centre built with React, Express, WebSockets (`ws`), Prisma, PostgreSQL, Redis Pub/Sub, and Google Gemini.

## Live URL & Verification Status

- **Frontend (Vercel):** https://krikbuzz-by-jivan.vercel.app/
- **API (Render):** https://krikbuzz-ecju.onrender.com (`GET /api/health` → `200`, `GET /api/matches/demo` → `200`)
- **Realtime WebSocket (Render):** https://krikbuzz-realtime.onrender.com (`GET /health` → `200`, `wss://krikbuzz-realtime.onrender.com/ws`)
- **Worker (Render):** https://krikbuzz-worker.onrender.com
- **What Is Verified Live:**
  - `GET https://krikbuzz-ecju.onrender.com/api/health` (`200 {"status":"ok","db":"ok"}`), `GET /api/matches`, and `GET /api/matches/demo` (`200`).
  - `GET https://krikbuzz-realtime.onrender.com/health` (`200 {"status":"ok"}`).
  - `GET https://krikbuzz-by-jivan.vercel.app/` (`200 text/html`).
  - 50 concurrent WebSocket clients on the live Render deployment (`node infra/scripts/verify-ws-50.mjs --url https://krikbuzz-ecju.onrender.com --ws-url https://krikbuzz-realtime.onrender.com --matchId demo --balls 3 --clients 50`): `3/3` balls (`87, 88, 89`), `0` missed balls, `13.65 ms` p95 spread, `17.84 ms` max spread.
  - All automated unit, integration (against `krikbuzz_test` PostgreSQL), TypeScript (`typecheck`), ESLint (`lint`), and production build (`vite build` + `tsc`) checks pass locally.
- **What Has NOT Been Verified Live:**
  - Physical browser microphone input (`SpeechRecognition`) and Service Worker notification prompts on a real mobile device over HTTPS.
  - Vercel direct deep-link SPA routing (`/matches/demo`) after adding `apps/web/vercel.json` (needs redeploy on Vercel).

---

## Feature & Verification Status

| Area | Status | Verification Evidence |
| --- | --- | --- |
| **M1 Auth & Roles** | Verified in tests | `auth.integration.test.ts` (`fan`/`admin` JWT, Argon2id, server role enforcement) |
| **M2 Live Feed & Data Model** | Verified in tests | `match.integration.test.ts` (monotonic `seq`, `loopNumber`, `?since=<seq>` recovery, scorecard math) |
| **Always-Live `demo` Match** | Verified in tests | `match.integration.test.ts` & `simulator.integration.test.ts` (2 loops with rising `seq`, DB outage backoff/retry, delayed reset retry) |
| **M3 Realtime WebSocket Hub** | Verified in tests | `realtime.test.ts` (mid-replay buffering, >200-ball paging, loop-boundary historical scoreboards, 50 concurrent clients `< 1s` across 2 instances) |
| **M4 Predictions & Leaderboards** | Verified in tests | `predictions.integration.test.ts` (next-unstarted-over lock including wide/no-ball, `FOR UPDATE` race lock, 10,000-prediction bulk SQL scoring, idempotent rerun) |
| **M5 Fan Chat & Moderation** | Verified in tests | `chat.unit.test.ts` & `chat.integration.test.ts` (5 msgs/10s rate limit, normalized English/Hindi/Hinglish abuse & threats → HTTP `422`, innocent cricket talk passes) |
| **M6 AI Features** | Verified in tests | `ai.unit.test.ts` & `ai.integration.test.ts` (deterministic DB Q&A without LLM key, ties, empty match, prompt injection & prediction refusal, invented-number rejection `502`, 60-ball batch-of-3 commentary with template fallback) |
| **M7 Product Quality** | Verified in unit/component tests & build | `apps/web` Vitest suite (`19` component/hook tests + `url.test.ts`) & `vite build` |
| **G1 Redis Pub/Sub Scaling** | Code + multi-instance WS test | `apps/api/src/lib/broadcast.ts` + `apps/realtime/src/server.ts` (multi-instance `ws` fan-out via Redis Pub/Sub) |
| **G2 AI Innings Summary** | Verified in tests | `ai.integration.test.ts` (`generateSummaryJob` with 3 highlights) |
| **Bonus Features** | Verified in `jsdom` tests & build | `pwa.test.tsx` (SW `showNotification` wrapped against errors, `Stale (Offline Cache)` badge, HTTPS `SpeechRecognition` guard) & `vite build` (`dist/sw.js` + PNG icons) |

---

## Architecture

See [ARCHITECTURE.md](file:///d:/Projects/Krikbuz/ARCHITECTURE.md) for the full diagram, Prisma data model, and design trade-offs.

- **Web (`apps/web`):** React + Vite + TanStack Query (`offlineFirst` for public match GETs) + Workbox PWA (`NetworkFirst` cache for `GET /api/matches` and `GET /api/matches/:id`). Uses same-origin `/api/*` and `wss://<host>/ws` in production.
- **API (`apps/api`):** Express + Prisma + PostgreSQL, canonical match engine, simulator manager, bulk SQL prediction scoring, deterministic DB Q&A + Gemini AI worker, and Redis/HTTP event publisher.
- **Realtime (`apps/realtime`):** Dedicated `ws` WebSocket hub supporting horizontal instances via Redis Pub/Sub (`krikbuzz:match:*`), paged replay (`?since=<seq>`), and mid-replay live buffering.
- **Worker (`apps/worker`):** Optional CricketData.org real-match sync worker.

---

## Setup & Local Development

### Prerequisites
- Node.js `>= 20` and `pnpm`
- PostgreSQL `>= 15` (`krikbuzz` and `krikbuzz_test` databases)
- Optional: Redis (`REDIS_URL`) for multi-instance WebSocket Pub/Sub

### 1. Environment Configuration
Copy `.env.example` to `.env` (never commit `.env` or real credentials/API keys):
```bash
cp .env.example .env
```
Configure `DATABASE_URL`, `TEST_DATABASE_URL`, `JWT_SECRET`, `INTERNAL_API_SECRET`, `ADMIN_NAME`, `ADMIN_EMAIL`, `ADMIN_PASSWORD`, and optional `GEMINI_API_KEY` / `CRICKETDATA_API_KEY`.

### 2. Install, Migrate, Seed & Run
```bash
pnpm install
pnpm --filter @krikbuzz/api prisma:generate
pnpm --filter @krikbuzz/api prisma:migrate:deploy
pnpm --filter @krikbuzz/api prisma:seed
pnpm dev
```

Default local ports:
- **Web:** `http://localhost:5173`
- **API:** `http://localhost:4000`
- **Realtime WS:** `ws://localhost:4001`

---

## Test Logins (Fans)

Create fan accounts directly via `/signup` or `POST /api/auth/signup`:
- Example fan 1: `fan1@example.com` / `FanPass123!` (registered via `/signup`)
- Example fan 2: `fan2@example.com` / `FanPass123!` (registered via `/signup`)
- **Admin login:** Seeded from `ADMIN_EMAIL` / `ADMIN_PASSWORD` in `.env` during `prisma:seed` (admin credentials are never committed to the repository).

---

## Known Limits

1. **Test Concurrency:** `apps/api` and `apps/realtime` integration suites share `krikbuzz_test` and truncate tables in `beforeEach`; run sequentially with `pnpm -r --workspace-concurrency=1 test`.
2. **Gemini RPM Budget:** Default `GEMINI_MAX_RPM=12` reserves `max(2, floor(12 / 3)) = 4` RPM for Ask the Match, moderation, and summaries; commentary batches up to 3 balls per call and falls back to factual template lines (`krikbuzz-template`) when quota is full or the LLM fails.
3. **In-Memory Ask Cache & Rate Limiters:** `askCache` is process-local per API instance; chat/ask rate limiters use Redis when `REDIS_URL` is configured and fall back to process memory otherwise.
4. **External Cricket Provider:** CricketData.org free tier has daily request caps and limited ball-by-ball coverage on some fixtures.

---

## What Breaks First at 100,000 Fans

1. **Single-Node WebSocket Connections & Event-Loop Fan-Out (Breaks First):** Holding 100k concurrent TLS/WS sockets and serializing/sending JSON frames on one Node `ws` process exhausts file descriptors, memory, and single-core CPU (`> 1s` delivery).
   - *Mitigation:* Scale `apps/realtime` horizontally behind a WebSocket-capable load balancer using Redis Pub/Sub (`REDIS_URL`) so each instance serves a subset of connections.
2. **PostgreSQL Reconnect Replay Thundering Herd:** If tens of thousands of mobile fans drop on a network blip and reconnect to `/ws?since=<seq>` simultaneously, `prisma.ball.findMany` replay queries will saturate PostgreSQL connections and I/O.
   - *Mitigation:* Put PgBouncer in front of PostgreSQL and cache recent serialized ball pages per live match in Redis.
3. **Hot-Row Lock Contention on `matches` (`FOR UPDATE`):** `submitPrediction` and `recordDelivery` both lock the live `matches` row to prevent first-ball prediction races; massive simultaneous prediction traffic at over boundaries will queue behind that row lock.
   - *Mitigation:* Move pre-over lock state checks to an atomic Redis Lua/hash gate or cache current-over state in Redis before hitting PostgreSQL.

---

## Verification Commands

```bash
pnpm typecheck
pnpm lint
pnpm -r --workspace-concurrency=1 test
pnpm build
# Against a live deployed URL:
node infra/scripts/verify-ws-50.mjs --url https://krikbuzz-ecju.onrender.com --ws-url https://krikbuzz-realtime.onrender.com --matchId demo --balls 3 --clients 50
```

---

## AI Usage Log

| Feature | Provider / Model | Grounding & Guardrails | Failure / Offline Behavior |
| --- | --- | --- | --- |
| **Ball-by-Ball Commentary** | Google Gemini (`GEMINI_MODEL`) + `krikbuzz-template` | Queued async batching (up to 3 balls/call), uses each ball's own data and historical score at that `seq`; reserves RPM for interactive features | Never blocks live feed; stores factual template line (`krikbuzz-template`) on LLM error/quota exhaustion |
| **Ask the Match (`POST /api/matches/:id/ask`)** | `krikbuzz-db` (deterministic) + Google Gemini | Common stats (`top scorer`, `wickets`, `score`, `run rate`, `target`, `best bowler`, `last over`) answered directly from PostgreSQL without LLM key; refuses predictions & prompt injections; rejects LLM answers containing numbers not in `MATCH_DATA` (`502 AI_UNGROUNDED_OUTPUT`) | Deterministic queries work without LLM key; non-deterministic queries return `503` if unconfigured or `502` on upstream/ungrounded error |
| **Innings & Match Summaries** | Google Gemini | Strict JSON (`summary` + 3 `highlights`) grounded in persisted current-loop match data | Skipped gracefully on timeout/error |
| **Chat Moderation** | `LocalRuleModerator` + Gemini (`GEMINI_CHAT_MODERATION=true` by default) | Normalizes case, spacing, punctuation, leetspeak, and repeated chars; blocks English/Hindi/Hinglish abuse & threats (`422`) without blocking cricket banter | Falls back to `LocalRuleModerator` if Gemini is unconfigured or times out |
