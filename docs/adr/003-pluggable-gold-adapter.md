# ADR 003: Pluggable Gold Data Adapter (SQLite Mirror, Neon Postgres, Databricks SQL)

- **Status:** Accepted
- **Date:** 2026-12-06

## Context
The public demo deployed on Vercel needs fast, reliable responses (< 500ms SQL latency) without breaking if a Databricks Free Edition SQL Warehouse sleeps, hits cold-start delays, or expires tokens. At the same time, the application must seamlessly connect to Project 1's real Databricks Unity Catalog Gold schema.

## Decision
Define a single `GoldDataAdapter` interface (`lib/db/adapter.ts`) with three interchangeable implementations controlled by `DATA_SOURCE`:
1. `sqlite` (default for 1-command local run & CI): Auto-seeded Node.js `node:sqlite` mirror of Project 1's exact Gold star schema, opened in `readOnly: true` mode for queries.
2. `postgres` (Neon / Docker Postgres): Executes every query inside `BEGIN TRANSACTION READ ONLY` with `SET LOCAL statement_timeout`.
3. `databricks`: Calls Databricks SQL Statement Execution REST API directly against `DATABRICKS_CATALOG.DATABRICKS_SCHEMA`.

All three adapters share the exact same `validateReadOnlySql` guardrail layer (`lib/db/guardrails.ts`).
