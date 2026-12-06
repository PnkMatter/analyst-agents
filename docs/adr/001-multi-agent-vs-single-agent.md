# ADR 001: Multi-Agent Architecture vs. Single Agent with Tools

- **Status:** Accepted
- **Date:** 2026-12-06

## Context
A single LLM agent with `describe_schema`, `run_sql`, and `render_chart` tools can answer simple analytical questions in fewer round trips. However, single-agent loops frequently mix SQL generation, visualization formatting, and prose synthesis into one large context window—making it harder to isolate failures, route cheaper models to mechanical steps, and enforce independent verification.

## Decision
Use an **explicit 4-agent pipeline** with clear, typed handoffs:
1. **Orchestrator Agent** (Primary model: Sonnet / GPT-4o) — plans delegation, injects conversation memory, and synthesizes final prose.
2. **SQL Agent** (Primary model) — owns schema inspection and guarded read-only SQL execution (`describe_schema`, `run_sql`).
3. **Chart Agent** (Fast model: Haiku / GPT-4o-mini, conditional) — runs **only** when SQL returns >= 2 chartable rows, outputting a strict Zod-validated Vega-Lite v5 spec.
4. **Reviewer Agent** (Deterministic code + Fast model fallback) — runs `compare_numbers` against raw SQL rows before streaming the final answer.

## Trade-offs
- **Pros:** Cost routing (fast models on Chart/Reviewer), independent auditability in the UI trace, deterministic verification boundary, and clean integration with Project 3's evaluation harness (per-agent metrics).
- **Cons:** Slight latency overhead vs. a single tool loop (~300–600ms extra when LLM calls are chained). Mitigated by making Chart conditional and Reviewer deterministic on the happy path (0 extra LLM tokens when all numbers match).
