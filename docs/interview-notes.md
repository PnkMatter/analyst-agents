# Interview Preparation Notes — Analyst Agents

Review these 12 high-probability technical interview questions (and concrete answers grounded in this codebase) before AI Engineer / Data Engineer interviews.

---

### 1. Why multi-agent instead of a single agent with tools? What are the trade-offs?
- **Answer:** A single agent with 4–5 tools works for simple prompts, but mixes SQL reasoning, chart encoding, and self-checking in one context window. Splitting into **Orchestrator → SQL → Chart → Reviewer** gives us three concrete wins:
  1. **Model routing by cost:** Sonnet / GPT-4o handles SQL & synthesis; Haiku / GPT-4o-mini handles Chart JSON spec generation and correction passes.
  2. **Conditional execution:** Chart Agent only runs if SQL returns ≥ 2 chartable rows.
  3. **Independent verification boundary:** The Reviewer inspects the draft against raw SQL rows deterministically (`compare_numbers`) rather than letting the generator grade its own homework.
- **Trade-off:** Extra orchestration code and ~300–600ms added latency on multi-step LLM chains—which we offset by making the Reviewer deterministic (0 extra LLM tokens on the happy path).

### 2. How do you prevent destructive SQL or prompt injection via data?
- **Defense in depth (3 layers):**
  1. **Application guardrail (`lib/db/guardrails.ts`):** Strips SQL comments, masks string literals, rejects stacked statements (`;`), requires `SELECT`/`WITH`, blocks 25+ DDL/DML/system keywords (`DROP`, `DELETE`, `PRAGMA`, `ATTACH`, `PG_SLEEP`, etc.), enforces a strict allowlist of the 5 Gold tables, and forces/caps `LIMIT`.
  2. **Database engine enforcement (`lib/db/adapter.ts`):** SQLite opens with `{ readOnly: true }`; Postgres wraps every query in `BEGIN TRANSACTION READ ONLY` + `SET LOCAL statement_timeout`; Databricks uses a read-only service principal / Gold schema scope.
  3. **Prompt injection via data:** Because SQL output is passed as structured JSON and verified numerically by `compare_numbers`, instructions hidden inside data rows cannot execute SQL or smuggle ungrounded numbers past the Reviewer.

### 3. How does handoff work and where does conversation state live?
- **Answer:** Handoffs are explicit TypeScript function calls inside `runAnalystOrchestrator` (`lib/agents/orchestrator.ts`) with typed inputs/outputs (`SqlAgentOutput`, `ChartAgentOutput`, `ReviewerAgentOutput`). Every transition emits a typed SSE `StreamEvent` so the UI shows live progress (`Orchestrator → SQL → Chart → Reviewer`).
- **State:** Conversation history is persisted in Postgres/Neon (`lib/db/memory.ts`, with a zero-config local SQLite fallback). On follow-up questions (e.g., *"And in Mexico?"*), the Orchestrator loads recent turns and passes them to the SQL Agent to resolve references.

### 4. Why is the Reviewer Agent deterministic instead of just another LLM?
- **Answer:** Pure LLM-as-reviewer adds latency and token cost on every turn and still suffers from sycophancy. Our `compare_numbers` tool (`lib/tools/index.ts`) extracts numeric claims from the draft, ignores non-metric tokens (years, ISO dates, quarters, NCM codes), and checks every number against SQL rows + exact derived aggregates (sum, avg, min, max, deltas). It runs in < 5ms with $0 cost on the happy path and only invokes a fast LLM correction pass if an ungrounded figure is caught.

### 5. How do you prove the Reviewer actually catches errors?
- **Answer:** Two ways:
  1. **Automated integration test (`tests/unit/orchestrator.test.ts`):** Injects an ungrounded number (`42.87%`), asserts `verdict.corrected === true`, and asserts the final answer removes the hallucinated claim.
  2. **Offline evaluation (Project 3 — LLM Eval Harness):** Runs a 50+ case golden dataset measuring groundedness and numeric accuracy with Reviewer OFF vs. ON, gating PRs in GitHub Actions.

### 6. How do you control LLM cost and latency?
- **Answer:**
  - **Tiered routing (`lib/llm/provider.ts`):** Primary model (Sonnet/GPT-4o) only for SQL generation and prose synthesis; Fast model (Haiku/GPT-4o-mini) for structured Vega-Lite specs and Reviewer rewrites.
  - **Conditional Chart Agent:** Skipped for scalar/single-row answers.
  - **Zero-token happy-path Reviewer:** Deterministic numeric verification costs $0 when the draft is already grounded.
  - **Streaming SSE:** Users see trace steps, SQL queries, and charts as soon as each agent finishes rather than waiting for the entire pipeline.
  - **Rate limiting (`lib/rate-limit.ts`):** Sliding-window IP rate limit on `/api/chat`.

### 7. Why support SQLite, Postgres, and Databricks through a pluggable adapter?
- **Answer:** Connecting a public portfolio demo directly to Databricks Free Edition risks cold-start latency or warehouse sleep errors. The `GoldDataAdapter` interface (`lib/db/adapter.ts`) mirrors Project 1's exact Gold star schema across SQLite (1-command local/CI), Neon Postgres (fast public demo), and Databricks SQL Warehouse (production lakehouse).

### 8. Why expose an MCP server in addition to the web app?
- **Answer:** The MCP server (`mcp-server/src/index.ts`) exposes `describe_schema` and `run_sql` over stdio using the exact same `GoldDataAdapter` and `validateReadOnlySql` guardrails. This allows analysts and engineers to query the Gold lakehouse directly inside Claude Desktop, Cursor, or Antigravity without duplicating business logic or security controls.

### 9. How do you handle SQL errors generated by the LLM?
- **Answer:** The SQL Agent runs with `maxSteps: 4` in Vercel AI SDK's `generateText`. If `run_sql` throws a syntax error or guardrail rejection, the tool error is returned to the SQL Agent in the same loop so it can inspect the error message and self-correct once before returning.

### 10. How do you handle Vega-Lite chart generation safely?
- **Answer:** The Chart Agent uses `generateObject` with a strict Zod schema (`RenderChartInputSchema`) rather than letting the LLM write raw arbitrary JSON. We then verify that `xField` and `yField` actually exist in `sqlResult.columns` before calling `buildVegaLiteSpec`. If validation fails, we fall back to a deterministic chart builder so the UI never breaks.

### 11. How would you scale this to 10,000+ concurrent users or multi-tenant enterprise data?
- **Answer:**
  1. Replace in-memory rate limiting with Redis (Upstash) sliding windows.
  2. Add row-level security (RLS) / tenant-scoped DB credentials per authenticated user JWT.
  3. Add semantic caching (Redis + embeddings) for repeated executive questions.
  4. Move long-running warehouse queries to an async job queue with SSE/WebSocket progress updates.
  5. Export OpenTelemetry traces to Langfuse/Datadog for p95 latency and cost-per-tenant alerts.

### 12. How does this connect to Projects 1 and 3 in your portfolio?
- **Answer:** Project 1 (**LATAM Open Lakehouse**) produces the tested Gold star schema (`dim_country`, `dim_indicator`, `dim_date`, `fct_indicator_observation`, `fct_trade_flow`). Project 2 (**Analyst Agents**) sits on top of that Gold schema to turn natural language into verified answers and charts. Project 3 (**LLM Eval & Observability**) continuously tests Project 2 against a 50+ case golden dataset with CI regression gates.
