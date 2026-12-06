# ADR 002: Hybrid Deterministic Reviewer Instead of Pure LLM-as-Reviewer

- **Status:** Accepted
- **Date:** 2026-12-06

## Context
Asking a second LLM to "double-check if the numbers look right" is slow, costs extra tokens on every turn, and still suffers from sycophancy (the reviewer LLM often agrees with plausible hallucinated numbers).

## Decision
Implement the Reviewer Agent (`lib/agents/reviewer-agent.ts`) as a **deterministic-first guardrail** (`compare_numbers` in `lib/tools/index.ts`):
- Extracts every quantitative claim from the draft answer (ignoring calendar years, ISO dates, quarters, and NCM codes).
- Cross-checks each claim against the exact numeric values returned by the SQL Agent (plus exact derived aggregates like min, max, avg, sum, and pairwise deltas) within a strict rounding tolerance.
- **Happy path:** 0 extra LLM calls and < 5ms latency.
- **Rejection path:** If any number is ungrounded, the Reviewer rejects the draft and triggers a targeted rewrite constrained strictly to the SQL output (with a deterministic SQL summary fallback if the rewrite still fails).

## Consequences
- Eliminates silent numeric hallucinations in production analytics responses.
- Creates a measurable before/after groundedness metric for Project 3 (LLM Eval & Observability Harness).
