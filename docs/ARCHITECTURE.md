# Architecture (Phase 4)

## Monorepo Layout
- `apps/api`: Express + TypeScript REST API, Prisma ORM, Argon2id, JWT auth, canonical cricket match engine, simulator, and `/api/internal/ingest`.
- `apps/realtime`: Dedicated `ws` WebSocket server handling match subscriptions (`/ws?matchId=<id>&since=<seq>`), `ping`/`pong` heartbeats, and sequence-based recovery from PostgreSQL.
- `apps/worker`: Background ingestion worker with `CricketProviderAdapter` isolation, `DailyQuotaGuard`, and rate-limit backoff.
- `apps/web`: React + TypeScript + Vite + Tailwind CSS frontend with `useMatchSocket` live WebSocket updates and provider freshness indicators.
- `packages/shared`: Shared Zod validation schemas, TypeScript DTOs, and WebSocket event contracts.
- `packages/config`: Shared TypeScript base configuration.

## Deferred Services (Later Phases)
- Predictions & Leaderboards — Phase 5
- Live Fan Chat & Moderation — Phase 6
- Gemini AI Commentary & Ask Match — Phase 7
- Redis Pub/Sub & distributed rate limiting — Phase 8
