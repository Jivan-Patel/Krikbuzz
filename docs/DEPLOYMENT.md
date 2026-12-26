# Production Deployment Guide (Krikbuzz Live)

## Recommended ₹0 / Low-Cost Topology
- **Frontend (`apps/web`):** Deploy static build (`apps/web/dist`) to **Cloudflare Pages** (`₹0`, HTTPS + global CDN).
- **Backend (`api`, `realtime`, `worker`) + PostgreSQL + Redis:** Single **Oracle Cloud Always Free ARM VM** (`₹0`) or a `€4–6/mo` VPS running Docker Compose + Caddy reverse proxy.

## Pre-Deploy Checklist
1. Set `NODE_ENV=production`.
2. Provide strong unique secrets for `JWT_SECRET`, `INTERNAL_API_SECRET`, and `DATABASE_URL` (startup fails if `INTERNAL_API_SECRET` uses the dev default).
3. Configure `CORS_ORIGIN`, `VITE_API_URL`, and `VITE_WS_URL` for your production domains (`https://` and `wss://`).
4. Apply database migrations before starting servers:
   ```bash
   pnpm --filter @krikbuzz/api prisma:migrate:deploy
   ```
5. Optionally set `REDIS_URL` to enable Redis Pub/Sub across multiple `apps/realtime` instances.

## Load Testing (`k6`)
```bash
k6 run -e API_URL=http://localhost:4000 -e WS_URL=ws://localhost:4001 -e MATCH_ID=<id> infra/k6/load-test.js
```
