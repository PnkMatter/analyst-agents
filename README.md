# Analyst Agents

> A multi-agent analytics assistant: ask a business question in plain English, and an orchestrator coordinates SQL, charting, and reviewer agents over a real lakehouse, streaming the answer with verified numbers.

Built in **TypeScript**, **Next.js 15 (App Router)**, **Vercel AI SDK**, **Vega-Lite**, **PostgreSQL/SQLite/Databricks**, and **Model Context Protocol (MCP)**.

---

## Problem It Solves

Asking an LLM directly about business metrics frequently produces plausible-sounding hallucinated numbers. **Analyst Agents** eliminates silent numeric fabrication by:
1. Querying a real **Gold star schema** (mirroring **Project 1: LATAM Open Lakehouse**) via strict read-only SQL guardrails.
2. Rendering interactive **Vega-Lite v5** visualizations only when the result set warrants a chart.
3. Running a **deterministic Reviewer Agent (`compare_numbers`)** that cross-checks every numeric claim in the draft against the raw SQL output—rejecting and rewriting any ungrounded figure before streaming the final answer.

---

## Architecture

```mermaid
flowchart TD
    U[User<br/>Next.js 15 Chat UI] -->|question| O[Orchestrator Agent]
    O -->|delegate| S[SQL Agent]
    O -->|conditional| C[Chart Agent]
    O -->|verify draft| R[Reviewer Agent]
    S -->|tool: describe_schema| DB[(Gold Layer<br/>SQLite · Neon Postgres · Databricks SQL)]
    S -->|tool: run_sql + guardrails| DB
    C -->|tool: render_chart| V[Vega-Lite v5 Spec]
    R -->|tool: compare_numbers| O
    O -->|SSE stream + live trace| U
    M[(Conversation Memory<br/>Postgres / SQLite)] <--> O
    MCP[Standalone MCP Server<br/>stdio] -.reuses guardrails & adapter.-> DB
```

---

## Agents & Responsibilities

| Agent | Model Tier | Responsibility | Tools |
|---|---|---|---|
| **Orchestrator** | Primary (`Sonnet` / `GPT-4o`) | Loads conversation memory, coordinates handoffs, synthesizes answer | `delegate` |
| **SQL Agent** | Primary (`Sonnet` / `GPT-4o`) | Inspects Gold schema, writes & executes read-only SQL with guardrails | `describe_schema`, `run_sql` |
| **Chart Agent** | Fast (`Haiku` / `GPT-4o-mini`) | Conditionally picks chart type (`line`/`bar`/`area`/`scatter`) and builds Vega-Lite spec | `render_chart` |
| **Reviewer Agent** | Deterministic + Fast fallback | Verifies every number against SQL ground truth; blocks & corrects discrepancies | `compare_numbers` |

---

## Quickstart (1 Command)

Works out of the box with **zero external accounts required** (defaults to an auto-seeded SQLite mirror of the Gold star schema and deterministic demo mode when no API key is set):

```bash
npm install && npm run dev
```

Open [http://localhost:3000](http://localhost:3000).

### Enable Live LLMs (Anthropic or OpenAI — 1-line switch)

Copy `.env.example` to `.env.local` and set your provider:

```bash
cp .env.example .env.local
```

```env
# Switch between "anthropic", "openai", or "demo" in 1 line:
LLM_PROVIDER=anthropic
ANTHROPIC_API_KEY=sk-ant-...

# Or switch to OpenAI:
# LLM_PROVIDER=openai
# OPENAI_API_KEY=sk-...
```

### Connect to Neon Postgres or Databricks SQL (Project 1 Gold Layer)

```env
# Option A: Neon / Postgres (also powers conversation memory)
DATA_SOURCE=postgres
DATABASE_URL=postgres://user:pass@host/db

# Option B: Databricks SQL Warehouse (Unity Catalog Gold)
DATA_SOURCE=databricks
DATABRICKS_HOST=https://<workspace>.cloud.databricks.com
DATABRICKS_TOKEN=dapi...
DATABRICKS_WAREHOUSE_ID=...
DATABRICKS_CATALOG=latam_lakehouse
DATABRICKS_SCHEMA=gold
```

### Run with Docker Compose (App + Postgres)

```bash
docker compose up --build
```

---

## Standalone MCP Server (Claude Desktop / Cursor / Antigravity)

Build the standalone MCP server:

```bash
npm run mcp:build
```

Add it to your MCP client configuration (e.g., `claude_desktop_config.json`):

```json
{
  "mcpServers": {
    "analyst-agents-gold": {
      "command": "node",
      "args": ["/absolute/path/to/analyst-agents/mcp-server/dist/mcp-server/src/index.js"],
      "env": {
        "DATA_SOURCE": "sqlite"
      }
    }
  }
}
```

Tools exposed over stdio:
- `describe_schema` — inspects Gold tables, columns, row counts, and sample values.
- `run_sql` — runs guarded read-only SQL queries against the Gold schema.

---

## Security & SQL Guardrails

Implemented in [`lib/db/guardrails.ts`](lib/db/guardrails.ts) and enforced at both application and DB engine layers:
- **Read-only allowlist:** Only `SELECT` and `WITH` (CTE) queries allowed.
- **Keyword blocklist:** Rejects DDL/DML and system functions (`DROP`, `DELETE`, `UPDATE`, `INSERT`, `PRAGMA`, `ATTACH`, `PG_SLEEP`, etc.).
- **No stacked queries:** Rejects `;` multi-statement injection.
- **Gold table allowlist:** Blocks access to system catalogs (`sqlite_master`, `pg_catalog`, etc.).
- **Row capping & timeouts:** Enforces/caps `LIMIT` (default 200 rows) and DB-level read-only transactions + statement timeouts.

---

## Scripts & Testing

```bash
npm run typecheck   # Strict TypeScript check
npm run lint        # ESLint (Next.js + TypeScript rules)
npm test            # Vitest unit & multi-agent integration tests
npm run test:e2e    # Playwright end-to-end tests
npm run mcp:build   # Compile standalone MCP server
npm run build       # Production Next.js build
```

---

## Technical Decisions & Interview Prep

- [`docs/adr/001-multi-agent-vs-single-agent.md`](docs/adr/001-multi-agent-vs-single-agent.md)
- [`docs/adr/002-deterministic-reviewer-guardrail.md`](docs/adr/002-deterministic-reviewer-guardrail.md)
- [`docs/adr/003-pluggable-gold-adapter.md`](docs/adr/003-pluggable-gold-adapter.md)
- [`docs/adr/004-standalone-mcp-server.md`](docs/adr/004-standalone-mcp-server.md)
- [`docs/interview-notes.md`](docs/interview-notes.md)

---

## License

MIT © 2026 Gabriel Resende
