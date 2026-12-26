# Development Guide

## Prerequisites
- Node.js 22+
- `pnpm` 9+
- PostgreSQL 16+ (local or managed)

## Environment Setup
Copy `.env.example` to `.env` in the repository root and update `DATABASE_URL`, `TEST_DATABASE_URL`, `JWT_SECRET`, and `ADMIN_*` values.

## Verification Commands
```bash
pnpm typecheck
pnpm lint
pnpm test
pnpm build
```
