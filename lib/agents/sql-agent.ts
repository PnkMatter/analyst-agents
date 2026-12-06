import { generateText, tool } from "ai";
import { z } from "zod";
import type { GoldDataAdapter } from "@/lib/db/adapter";
import { getLanguageModel } from "@/lib/llm/provider";
import { RunSqlInputSchema } from "@/lib/tools";
import type { SqlQueryResult, StoredMessage, TableSchema } from "@/lib/types";

export interface SqlAgentOutput {
  sqlResults: SqlQueryResult[];
  schemaUsed: TableSchema[];
  sqlSummary: string;
  inputTokens: number;
  outputTokens: number;
}

function formatSchemaForPrompt(schemas: TableSchema[]): string {
  return schemas
    .map((t) => {
      const cols = t.columns
        .map((c) => `  - ${c.name} (${c.type}): ${c.description}`)
        .join("\n");
      const samples = t.sampleValues
        ? `\n  Sample values: ${Object.entries(t.sampleValues)
            .map(([k, v]) => `${k}=[${v.join(", ")}]`)
            .join("; ")}`
        : "";
      return `Table ${t.name} (${t.rowCount} rows) — ${t.description}\n${cols}${samples}`;
    })
    .join("\n\n");
}

function pickDemoSql(
  question: string,
  history: StoredMessage[],
): { sql: string; summary: string } {
  const q = question.toLowerCase();
  const prevText = history
    .slice(-4)
    .map((m) => m.content.toLowerCase())
    .join(" ");

  const asksMexicoFollowup =
    (q.includes("mexico") || q.includes("méxico") || q.includes("mex")) &&
    q.length < 48;

  // Trade flows / NCM / bearings / soybeans / exports / imports
  if (
    q.includes("trade") ||
    q.includes("export") ||
    q.includes("import") ||
    q.includes("bearing") ||
    q.includes("rolamento") ||
    q.includes("soybean") ||
    q.includes("soja") ||
    q.includes("ncm") ||
    q.includes("balança") ||
    (asksMexicoFollowup && (prevText.includes("trade") || prevText.includes("export")))
  ) {
    const countryFilter =
      q.includes("mexico") || q.includes("méxico")
        ? "AND f.country_code = 'MEX'"
        : q.includes("brazil") || q.includes("brasil")
          ? "AND f.country_code = 'BRA'"
          : "";
    return {
      sql: `SELECT
  c.country_name,
  f.product_group,
  f.flow_type,
  d.year,
  ROUND(SUM(f.fob_usd_millions), 2) AS total_fob_usd_millions,
  ROUND(SUM(f.net_weight_tons), 0) AS total_weight_tons
FROM fct_trade_flow f
JOIN dim_country c ON c.country_code = f.country_code
JOIN dim_date d ON d.date_key = f.date_key
WHERE d.year IN (2024, 2025) ${countryFilter}
GROUP BY c.country_name, f.product_group, f.flow_type, d.year
ORDER BY d.year DESC, total_fob_usd_millions DESC
LIMIT 20`,
      summary: "Aggregated annual trade flows (FOB USD millions and weight) by country and product group.",
    };
  }

  // GDP / Unemployment
  if (
    q.includes("gdp") ||
    q.includes("pib") ||
    q.includes("unemployment") ||
    q.includes("desemprego")
  ) {
    const indicator =
      q.includes("unemployment") || q.includes("desemprego")
        ? "UNEMPLOYMENT"
        : "GDP_YOY";
    const countryFilter =
      q.includes("mexico") || q.includes("méxico")
        ? "AND o.country_code = 'MEX'"
        : q.includes("brazil") || q.includes("brasil")
          ? "AND o.country_code = 'BRA'"
          : "";
    return {
      sql: `SELECT
  d.year_month,
  c.country_name,
  o.value AS ${indicator.toLowerCase()}
FROM fct_indicator_observation o
JOIN dim_country c ON c.country_code = o.country_code
JOIN dim_date d ON d.date_key = o.date_key
WHERE o.indicator_code = '${indicator}'
  AND d.year >= 2024 ${countryFilter}
ORDER BY d.date_key ASC, c.country_name ASC
LIMIT 60`,
      summary: `Queried quarterly ${indicator} series from 2024 onward.`,
    };
  }

  // Exchange rate / FX / USD/BRL
  if (
    q.includes("fx") ||
    q.includes("exchange") ||
    q.includes("câmbio") ||
    q.includes("cambio") ||
    q.includes("usd/brl") ||
    q.includes("dollar") ||
    q.includes("dólar")
  ) {
    const country =
      q.includes("mexico") || q.includes("méxico") ? "MEX" : "BRA";
    return {
      sql: `SELECT
  d.year_month,
  c.country_name,
  o.value AS fx_per_usd,
  o.yoy_change
FROM fct_indicator_observation o
JOIN dim_country c ON c.country_code = o.country_code
JOIN dim_date d ON d.date_key = o.date_key
WHERE o.indicator_code = 'FX_USD'
  AND o.country_code = '${country}'
  AND d.year >= 2024
ORDER BY d.date_key ASC
LIMIT 36`,
      summary: `Queried monthly FX_USD trajectory for ${country} (2024–2025).`,
    };
  }

  // Inflation / IPCA / CPI
  if (
    q.includes("inflation") ||
    q.includes("inflação") ||
    q.includes("inflacao") ||
    q.includes("ipca") ||
    q.includes("cpi") ||
    (asksMexicoFollowup &&
      (prevText.includes("inflation") || prevText.includes("ipca") || prevText.includes("cpi")))
  ) {
    const countryFilter =
      q.includes("mexico") || q.includes("méxico")
        ? "AND o.country_code = 'MEX'"
        : q.includes("brazil") || q.includes("brasil")
          ? "AND o.country_code IN ('BRA', 'USA')"
          : "AND o.country_code IN ('BRA', 'MEX', 'CHL', 'USA')";
    return {
      sql: `SELECT
  d.year_month,
  c.country_name,
  o.value AS cpi_yoy_pct
FROM fct_indicator_observation o
JOIN dim_country c ON c.country_code = o.country_code
JOIN dim_date d ON d.date_key = o.date_key
WHERE o.indicator_code = 'CPI_YOY'
  AND d.year = 2025 ${countryFilter}
ORDER BY d.date_key ASC, c.country_name ASC
LIMIT 60`,
      summary: "Queried 2025 monthly CPI/IPCA YoY inflation across selected countries.",
    };
  }

  // Default: Policy Rate (Selic / Banxico / Fed Funds) comparison
  const countryFilter =
    q.includes("mexico") || q.includes("méxico")
      ? "AND o.country_code = 'MEX'"
      : q.includes("selic") || q.includes("brazil") || q.includes("brasil")
        ? "AND o.country_code IN ('BRA', 'USA')"
        : "AND o.country_code IN ('BRA', 'MEX', 'CHL', 'USA')";

  return {
    sql: `SELECT
  d.year_month,
  c.country_name,
  o.value AS policy_rate_pct
FROM fct_indicator_observation o
JOIN dim_country c ON c.country_code = o.country_code
JOIN dim_date d ON d.date_key = o.date_key
WHERE o.indicator_code = 'POLICY_RATE'
  AND d.year = 2025 ${countryFilter}
ORDER BY d.date_key ASC, c.country_name ASC
LIMIT 60`,
    summary: "Queried 2025 monthly central bank policy rates from the Gold layer.",
  };
}

export async function runSqlAgent(params: {
  question: string;
  history: StoredMessage[];
  adapter: GoldDataAdapter;
  onToolCall?: (info: { toolName: string; sql?: string; rowCount?: number }) => void;
}): Promise<SqlAgentOutput> {
  const { question, history, adapter, onToolCall } = params;
  const model = getLanguageModel("primary");

  // Always inspect schema first so the SQL agent has exact column/value ground truth
  const schemaUsed = await adapter.describeSchema();
  onToolCall?.({ toolName: "describe_schema" });

  // Deterministic demo mode when no LLM API key is configured
  if (!model) {
    const plan = pickDemoSql(question, history);
    const result = await adapter.runQuery(plan.sql);
    onToolCall?.({
      toolName: "run_sql",
      sql: result.sql,
      rowCount: result.rowCount,
    });
    return {
      sqlResults: [result],
      schemaUsed,
      sqlSummary: plan.summary,
      inputTokens: 0,
      outputTokens: 0,
    };
  }

  const sqlResults: SqlQueryResult[] = [];
  const recentContext = history
    .slice(-4)
    .map((m) => `${m.role.toUpperCase()}: ${m.content.slice(0, 300)}`)
    .join("\n");

  const systemPrompt = `You are the SQL Agent in a multi-agent analytics system querying the LATAM Open Lakehouse Gold star schema (${adapter.dialect}).

RULES:
1. Call \`run_sql\` with clean, read-only SELECT or WITH queries using ONLY the tables and columns in the schema below.
2. Never invent data or guess numbers. Always query the database.
3. Prefer explicit JOINs with dim_country, dim_indicator, and dim_date so output rows are human-readable (country_name, year_month, etc.).
4. Keep result sets concise (<= 60 rows when possible) using GROUP BY, ORDER BY, and LIMIT.
5. If a query fails, inspect the error and retry once with corrected SQL.
6. After getting the data, return a brief 1-2 sentence factual summary of what was retrieved.

GOLD SCHEMA:
${formatSchemaForPrompt(schemaUsed)}`;

  const prompt = recentContext
    ? `Recent conversation:\n${recentContext}\n\nCurrent user question: ${question}`
    : `User question: ${question}`;

  const result = await generateText({
    model,
    system: systemPrompt,
    prompt,
    maxSteps: 4,
    tools: {
      describe_schema: tool({
        description: "Inspect Gold star schema tables, columns, and sample values.",
        parameters: z.object({}),
        execute: async () => {
          onToolCall?.({ toolName: "describe_schema" });
          return schemaUsed;
        },
      }),
      run_sql: tool({
        description:
          "Execute a read-only SELECT/WITH SQL query against the Gold schema.",
        parameters: RunSqlInputSchema,
        execute: async ({ sql }) => {
          const queryRes = await adapter.runQuery(sql);
          sqlResults.push(queryRes);
          onToolCall?.({
            toolName: "run_sql",
            sql: queryRes.sql,
            rowCount: queryRes.rowCount,
          });
          return {
            columns: queryRes.columns,
            rowCount: queryRes.rowCount,
            truncated: queryRes.truncated,
            rows: queryRes.rows.slice(0, 60),
          };
        },
      }),
    },
  });

  return {
    sqlResults,
    schemaUsed,
    sqlSummary: result.text || `Executed ${sqlResults.length} SQL query(ies).`,
    inputTokens: result.usage?.promptTokens ?? 0,
    outputTokens: result.usage?.completionTokens ?? 0,
  };
}
