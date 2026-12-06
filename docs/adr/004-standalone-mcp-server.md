# ADR 004: Standalone MCP Server Sharing Core Guardrails

- **Status:** Accepted
- **Date:** 2026-12-06

## Context
Analytics teams increasingly want to query their curated Gold lakehouse directly from AI coding/desktop clients (Claude Desktop, Cursor, Antigravity) without duplicating SQL safety logic or schema definitions.

## Decision
Package a standalone TypeScript MCP server (`mcp-server/src/index.ts`) using `@modelcontextprotocol/sdk` over stdio that imports `getGoldDataAdapter()` directly from `lib/db/adapter.ts`. It exposes two tools:
- `describe_schema`
- `run_sql`

## Consequences
- Single source of truth for Gold schema metadata, table allowlists, DDL/DML blocking, and row caps across both the Next.js web app and external MCP clients.
- Built and verified independently in CI via `npm run mcp:build`.
