# Krikbuzz Live

A full-stack, mobile-first real-time cricket match centre with live WebSocket ball-by-ball updates, missed-ball recovery, over predictions, fan chat, external real-match synchronization, and grounded Gemini AI features.

## Feature Status

| Area | Status | Notes |
| --- | --- | --- |
| **M1 Auth & Roles** | Complete | `POST /api/auth/signup`, `POST /api/auth/login`, `GET /api/auth/me`, Argon2id hashing, Bearer JWT, server-enforced `fan` and `admin` roles |
| **M2 Live Feed & Data Model** | Complete | Canonical match engine (`apps/api/src/engine/`), atomic `(matchId, seq)` balls, runs/wickets/legal-ball overs/run rate, `GET /api/matches/:id/balls?since=<seq>` |
| **Always-Live `demo` Match** | Complete | `id: "demo"`, 5-over T20 simulation at 1 ball / 3 seconds, auto-starts on API boot and loops forever after completion |
| **M3 Realtime WebSocket Hub** | Complete | Dedicated `apps/realtime` (`ws`) at `/ws?matchId=<id>&since=<seq>`, persistence-before-broadcast, ordered replay before live events; tested with 50 concurrent clients `< 1s` |
| **M4 Predictions & Leaderboards** | Complete | `0-5`, `6-10`, `11+` buckets, 1 pick per fan per over, server-authoritative over lock, `10` / `3` / `0` scoring, match & global leaderboards |
| **M5 Fan Chat & Moderation** | Complete | Room-isolated chat, 5 msgs / 10s rate limit, `LocalRuleModerator` + optional Gemini moderation returning HTTP `422` |
| **M6 AI Features** | Complete | Non-blocking async ball-by-ball commentary, grounded **Ask the Match** Q&A (`POST /api/matches/:id/ask`), prompt-injection & hallucination guardrails |
| **M7 Product Quality** | Complete | Editorial broadcast UI (`apps/web`), mobile bottom nav + match sub-tabs, loading/empty/error states, accessibility labels |
| **G1 Redis Pub/Sub Scaling** | Complete | Multi-instance WebSocket fan-out via `REDIS_URL` with local HTTP fallback |
| **G2 AI Innings Summary** | Complete | Automated innings & match summaries with 3 highlights (`AiSummaryCard`) |
| **Bonus Features** | Complete | Browser wicket push notifications, offline PWA scorecard (`NetworkFirst` for public match GETs), voice input for Ask the Match |
| **Real Match Sync (Extra)** | Complete | Background worker (`apps/worker`) syncing live/upcoming/completed matches from CricketData.org (`CRICKETDATA_API_KEY`) |

---

## Setup & Local Development

### Prerequisites
- Node.js `>= 20` and `pnpm`
- PostgreSQL `>= 15` (two databases: `krikbuzz` and `krikbuzz_test`)
- Optional: Redis (`REDIS_URL`) for multi-instance WebSocket Pub/Sub

### 1. Environment Configuration
Copy `.env.example` to `.env` at the repository root and configure your values:
```bash
cp .env.example .env
```
Key variables in `.env.example`:
- `DATABASE_URL` / `TEST_DATABASE_URL`: PostgreSQL connection strings (`krikbuzz` for dev, `krikbuzz_test` for integration tests).
- `JWT_SECRET`, `INTERNAL_API_SECRET`: At least 32-char / 16-char random secrets.
- `ADMIN_NAME`, `ADMIN_EMAIL`, `ADMIN_PASSWORD`: Initial admin account seeded idempotently.
- `GEMINI_API_KEY`, `GEMINI_MODEL`, `GEMINI_MAX_RPM`: Optional Google Gemini credentials for AI commentary, Q&A, summaries, and chat moderation.
- `CRICKETDATA_API_KEY`: Optional CricketData.org key for real-match discovery in `apps/worker`.

### 2. Install, Migrate, Seed & Run
```bash
pnpm install
pnpm --filter @krikbuzz/api prisma:generate
pnpm --filter @krikbuzz/api prisma:migrate:deploy
pnpm --filter @krikbuzz/api prisma:seed
pnpm dev
```

Default local ports:
- **Web (`apps/web`):** `http://localhost:5173`
- **API (`apps/api`):** `http://localhost:4000`
- **Realtime WS (`apps/realtime`):** `ws://localhost:4001`

---

## Test Logins

- **Admin Account (seeded via `prisma:seed`):**
  - Email: value of `ADMIN_EMAIL` in `.env` (default in `.env.example`: `admin@krikbuzz.local`)
  - Password: value of `ADMIN_PASSWORD` in `.env` (default in `.env.example`: `ChangeMeAdmin123!`)
- **Fan Account:**
  - Register any new account at `/signup` (or `POST /api/auth/signup`), which creates a `fan` user on the server.

---

## Required API & WebSocket Contract

- `GET /api/health` → `{ "status": "ok", ... }`
- `POST /api/auth/signup` `{ email, password, name }` → `{ "token", "user" }`
- `POST /api/auth/login` `{ email, password }` → `{ "token", "user" }`
- `GET /api/matches`
- `GET /api/matches/:id/balls?since=<seq>` → `{ "balls": [...] }`
- `WS /ws?matchId=<id>&since=<seq>` → JSON messages with `"type": "ball"` and monotonic `"seq"`
- `POST /api/matches/:id/predictions` `{ innings, over, bucket }` (`0-5`, `6-10`, `11+`)
- `GET /api/matches/:id/leaderboard`
- `POST /api/matches/:id/chat` `{ text }`
- `POST /api/matches/:id/ask` `{ question }` → `{ "answer": "...", "groundedAtSeq": ..., "disclaimer": "..." }`
- `POST /api/matches/:id/simulate` (Admin only)

---

## Verification Commands

```bash
pnpm typecheck
pnpm lint
pnpm test
pnpm build
```

---

## AI Usage Log

| Feature | Provider / Model | Grounding & Guardrails | Failure / Offline Behavior |
| --- | --- | --- | --- |
| **Ball-by-Ball Commentary** | Google Gemini (`GEMINI_MODEL`, default `gemini-2.5-flash-lite` / `gemini-3.5-flash-lite`) | Triggered asynchronously after ball persistence; receives only persisted delivery + current innings state; `(matchId, ballSeq)` unique constraint prevents duplicate generation | Never blocks scoring or WebSocket broadcast; falls back silently to official/simulator commentary |
| **Ask the Match (`POST /api/matches/:id/ask`)** | Google Gemini | Strict system instruction to answer **only** from serialized PostgreSQL match state, player scorecards, and recent balls; prompt-injection patterns stripped; returns `groundedAtSeq` and disclaimer; refuses unanswerable questions | Returns HTTP `502` / graceful error UI (`Unable to reach match assistant`) without breaking scoreboard |
| **Innings & Match Summaries** | Google Gemini | Generated from persisted innings scorecards and key ball events with 3 structured highlights | Skipped gracefully if quota/API key is unavailable |
| **Chat Moderation** | `LocalRuleModerator` + optional Gemini (`GEMINI_CHAT_MODERATION`) | Fast local profanity/spam/rate-limit check (`5 msgs / 10s`) runs first; Gemini runs only as optional second layer and returns HTTP `422` for abusive content | Falls back to `LocalRuleModerator` if Gemini is disabled or times out |
| **Token & Quota Tracking** | PostgreSQL `AiUsageLog` + RPM limiter | Enforces `GEMINI_MAX_RPM` and records prompt/output tokens per request (`GET /api/metrics` for admins) | Prevents runaway API spend on `₹0` free tier |
