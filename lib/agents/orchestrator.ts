import crypto from "node:crypto";
import { generateText } from "ai";
import type { GoldDataAdapter } from "@/lib/db/adapter";
import {
  estimateCostUsd,
  getLanguageModel,
  resolveProviderConfig,
} from "@/lib/llm/provider";
import type {
  AgentTraceStep,
  ChartArtifact,
  ReviewVerdict,
  SqlQueryResult,
  StoredMessage,
  StreamEvent,
  UsageMetrics,
} from "@/lib/types";
import { runChartAgent } from "./chart-agent";
import { runReviewerAgent } from "./reviewer-agent";
import { runSqlAgent } from "./sql-agent";

export interface OrchestratorInput {
  conversationId: string;
  question: string;
  history: StoredMessage[];
  adapter: GoldDataAdapter;
  simulateHallucination?: boolean;
  onEvent?: (event: StreamEvent) => void;
}

export interface OrchestratorOutput {
  assistantMessage: StoredMessage;
}

function buildGroundedFallbackAnswer(
  question: string,
  sqlResults: SqlQueryResult[],
): string {
  const primary = sqlResults[0];
  if (!primary || primary.rows.length === 0) {
    return `No matching records were found in the LATAM Open Lakehouse Gold schema for: "${question}".`;
  }

  const rows = primary.rows;
  const cols = primary.columns;
  const numericCol =
    cols.find((c) => typeof rows[0][c] === "number" && c !== "year") ??
    cols.find((c) => typeof rows[0][c] === "number");
  const labelCol =
    cols.find((c) => c === "country_name" || c === "product_group") ??
    cols.find((c) => typeof rows[0][c] === "string");
  const dateCol = cols.find((c) => c === "year_month" || c === "date_key" || c === "year");

  const lines: string[] = [];
  lines.push(`### Verified Analysis`);
  lines.push(
    `Queried **${primary.rowCount} rows** from the Gold layer (\`${primary.source}\`).`,
  );

  if (numericCol && labelCol) {
    // Summarize latest/top values grouped by labelCol
    const grouped = new Map<string, { first: number; last: number; lastPeriod?: string }>();
    for (const row of rows) {
      const label = String(row[labelCol]);
      const val = Number(row[numericCol]);
      if (!Number.isFinite(val)) continue;
      const period = dateCol ? String(row[dateCol]) : undefined;
      const entry = grouped.get(label);
      if (!entry) {
        grouped.set(label, { first: val, last: val, lastPeriod: period });
      } else {
        entry.last = val;
        entry.lastPeriod = period;
      }
    }

    lines.push("");
    for (const [label, stats] of Array.from(grouped.entries()).slice(0, 6)) {
      const periodSuffix = stats.lastPeriod ? ` (${stats.lastPeriod})` : "";
      if (stats.first !== stats.last) {
        lines.push(
          `- **${label}:** moved from **${stats.first}** to **${stats.last}**${periodSuffix}.`,
        );
      } else {
        lines.push(`- **${label}:** **${stats.last}**${periodSuffix}.`);
      }
    }
  } else {
    lines.push("");
    for (const row of rows.slice(0, 5)) {
      lines.push(
        `- ${Object.entries(row)
          .map(([k, v]) => `${k}: **${v}**`)
          .join(" · ")}`,
      );
    }
  }

  return lines.join("\n");
}

function injectHallucinatedNumber(text: string): string {
  return `${text}\n\n*(Draft estimate: projected regional benchmark at 42.87%)*`;
}

export async function runAnalystOrchestrator(
  input: OrchestratorInput,
): Promise<OrchestratorOutput> {
  const {
    conversationId,
    question,
    history,
    adapter,
    simulateHallucination = false,
    onEvent,
  } = input;

  const overallStart = performance.now();
  const providerCfg = resolveProviderConfig();
  const trace: AgentTraceStep[] = [];
  let totalInputTokens = 0;
  let totalOutputTokens = 0;

  const emitTrace = (step: AgentTraceStep) => {
    const idx = trace.findIndex((s) => s.id === step.id);
    if (idx >= 0) {
      trace[idx] = step;
    } else {
      trace.push(step);
    }
    onEvent?.({ type: "trace", step });
  };

  onEvent?.({
    type: "meta",
    conversationId,
    provider: providerCfg.provider,
    dataSource: adapter.source,
  });

  // -------------------------------------------------------------------------
  // Step 1: Orchestrator plans delegation
  // -------------------------------------------------------------------------
  const planStepId = crypto.randomUUID();
  const planStart = performance.now();
  emitTrace({
    id: planStepId,
    agent: "orchestrator",
    title: "Plan analysis & delegate to SQL Agent",
    status: "running",
    startedAt: new Date().toISOString(),
  });

  const shouldSimulateCatch =
    simulateHallucination || /--test-reviewer|test reviewer/i.test(question);

  emitTrace({
    id: planStepId,
    agent: "orchestrator",
    title: "Plan analysis & delegate to SQL Agent",
    status: "completed",
    startedAt: new Date().toISOString(),
    durationMs: Math.round(performance.now() - planStart),
    summary:
      history.length > 0
        ? `Loaded ${history.length} prior message(s) for follow-up context; delegating to SQL Agent.`
        : "Parsed business question; delegating schema inspection and SQL execution to SQL Agent.",
    toolName: "delegate(sql_agent)",
  });

  // -------------------------------------------------------------------------
  // Step 2: SQL Agent queries Gold schema with guardrails
  // -------------------------------------------------------------------------
  const sqlStepId = crypto.randomUUID();
  const sqlStart = performance.now();
  emitTrace({
    id: sqlStepId,
    agent: "sql",
    title: "Inspect Gold schema & run read-only SQL",
    status: "running",
    startedAt: new Date().toISOString(),
  });

  const sqlOutput = await runSqlAgent({
    question,
    history,
    adapter,
    onToolCall: (info) => {
      emitTrace({
        id: sqlStepId,
        agent: "sql",
        title:
          info.toolName === "run_sql"
            ? "Executed guarded read-only SQL"
            : "Inspected Gold star schema",
        status: "running",
        startedAt: new Date().toISOString(),
        toolName: info.toolName,
        sql: info.sql,
        rowCount: info.rowCount,
      });
    },
  });

  totalInputTokens += sqlOutput.inputTokens;
  totalOutputTokens += sqlOutput.outputTokens;

  for (const r of sqlOutput.sqlResults) {
    onEvent?.({ type: "sql_result", result: r });
  }

  const totalRows = sqlOutput.sqlResults.reduce((acc, r) => acc + r.rowCount, 0);
  emitTrace({
    id: sqlStepId,
    agent: "sql",
    title: "Inspect Gold schema & run read-only SQL",
    status: "completed",
    startedAt: new Date().toISOString(),
    durationMs: Math.round(performance.now() - sqlStart),
    summary: `${sqlOutput.sqlResults.length} query(ies) returned ${totalRows} rows from ${adapter.source}.`,
    sql: sqlOutput.sqlResults[0]?.sql,
    rowCount: totalRows,
    toolName: "run_sql",
  });

  // -------------------------------------------------------------------------
  // Step 3: Chart Agent (conditional — only when data is visualizable)
  // -------------------------------------------------------------------------
  const chartStepId = crypto.randomUUID();
  const chartStart = performance.now();
  emitTrace({
    id: chartStepId,
    agent: "chart",
    title: "Evaluate chartability & build Vega-Lite spec",
    status: "running",
    startedAt: new Date().toISOString(),
  });

  const chartOutput = await runChartAgent({
    question,
    sqlResults: sqlOutput.sqlResults,
  });
  totalInputTokens += chartOutput.inputTokens;
  totalOutputTokens += chartOutput.outputTokens;

  const chart: ChartArtifact | null = chartOutput.chart;
  if (chart) {
    onEvent?.({ type: "chart", chart });
  }

  emitTrace({
    id: chartStepId,
    agent: "chart",
    title: chart
      ? `Generated ${chart.chartType} chart (Vega-Lite v5)`
      : "Chart generation skipped",
    status: "completed",
    startedAt: new Date().toISOString(),
    durationMs: Math.round(performance.now() - chartStart),
    summary: chart ? chart.description : chartOutput.skippedReason,
    toolName: chart ? "render_chart" : undefined,
  });

  // -------------------------------------------------------------------------
  // Step 4: Orchestrator drafts answer from SQL results
  // -------------------------------------------------------------------------
  const draftStepId = crypto.randomUUID();
  const draftStart = performance.now();
  emitTrace({
    id: draftStepId,
    agent: "orchestrator",
    title: "Synthesize analytical draft",
    status: "running",
    startedAt: new Date().toISOString(),
  });

  const groundedFallback = buildGroundedFallbackAnswer(
    question,
    sqlOutput.sqlResults,
  );

  let draftAnswer = groundedFallback;
  const primaryModel = getLanguageModel("primary");

  if (primaryModel && sqlOutput.sqlResults.length > 0) {
    const sqlDump = sqlOutput.sqlResults
      .map(
        (r, i) =>
          `Query #${i + 1} (${r.rowCount} rows):\n${JSON.stringify(r.rows.slice(0, 40))}`,
      )
      .join("\n\n");

    const synth = await generateText({
      model: primaryModel,
      system: `You are the Orchestrator Agent synthesizing an executive analytics answer from verified SQL results.
STRICT RULES:
- Cite ONLY numbers that appear in the SQL results (or exact differences between them).
- Never invent benchmarks, forecasts, or external statistics.
- Answer in the same language as the user's question (English or Portuguese).
- Use concise Markdown bullet points and bold key figures.`,
      prompt: `User question: ${question}\n\nSQL Results:\n${sqlDump}`,
    });

    totalInputTokens += synth.usage?.promptTokens ?? 0;
    totalOutputTokens += synth.usage?.completionTokens ?? 0;
    draftAnswer = synth.text.trim() || groundedFallback;
  }

  if (shouldSimulateCatch) {
    draftAnswer = injectHallucinatedNumber(draftAnswer);
  }

  emitTrace({
    id: draftStepId,
    agent: "orchestrator",
    title: "Synthesize analytical draft",
    status: "completed",
    startedAt: new Date().toISOString(),
    durationMs: Math.round(performance.now() - draftStart),
    summary: shouldSimulateCatch
      ? "Draft synthesized (injected synthetic wrong figure to demonstrate Reviewer guardrail)."
      : "Draft synthesized from SQL results; handing off to Reviewer Agent.",
  });

  // -------------------------------------------------------------------------
  // Step 5: Reviewer Agent verifies every number against SQL ground truth
  // -------------------------------------------------------------------------
  const reviewStepId = crypto.randomUUID();
  const reviewStart = performance.now();
  emitTrace({
    id: reviewStepId,
    agent: "reviewer",
    title: "Verify numeric claims against SQL output",
    status: "running",
    startedAt: new Date().toISOString(),
    toolName: "compare_numbers",
  });

  const reviewOutput = await runReviewerAgent({
    question,
    draftAnswer,
    sqlResults: sqlOutput.sqlResults,
    groundedFallbackAnswer: groundedFallback,
  });

  totalInputTokens += reviewOutput.inputTokens;
  totalOutputTokens += reviewOutput.outputTokens;

  const verdict: ReviewVerdict = reviewOutput.finalVerdict;
  onEvent?.({ type: "review", verdict });

  emitTrace({
    id: reviewStepId,
    agent: "reviewer",
    title: verdict.corrected
      ? "Blocked ungrounded number & corrected answer"
      : `Verified ${verdict.matchedCount}/${verdict.totalNumbersChecked} numbers`,
    status: verdict.corrected ? "warning" : "completed",
    startedAt: new Date().toISOString(),
    durationMs: Math.round(performance.now() - reviewStart),
    summary: verdict.notes,
    toolName: "compare_numbers",
    reviewVerdict: verdict,
  });

  // -------------------------------------------------------------------------
  // Step 6: Stream verified final answer token-by-token
  // -------------------------------------------------------------------------
  const finalText = reviewOutput.finalAnswer;
  const chunks = finalText.match(/\S+\s*/g) ?? [finalText];
  for (const chunk of chunks) {
    onEvent?.({ type: "token", text: chunk });
  }

  const totalDurationMs = Math.round(performance.now() - overallStart);
  const usage: UsageMetrics = {
    provider: providerCfg.provider,
    model: providerCfg.primaryModelName,
    inputTokens: totalInputTokens,
    outputTokens: totalOutputTokens,
    estimatedCostUsd: estimateCostUsd(
      providerCfg.provider,
      providerCfg.primaryModelName,
      totalInputTokens,
      totalOutputTokens,
    ),
    totalDurationMs,
  };

  const assistantMessage: StoredMessage = {
    id: crypto.randomUUID(),
    conversationId,
    role: "assistant",
    content: finalText,
    createdAt: new Date().toISOString(),
    trace,
    sqlResults: sqlOutput.sqlResults,
    chart,
    review: verdict,
    usage,
  };

  onEvent?.({ type: "done", message: assistantMessage });
  return { assistantMessage };
}
