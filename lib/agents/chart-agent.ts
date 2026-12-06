import { generateObject } from "ai";
import { getLanguageModel } from "@/lib/llm/provider";
import { RenderChartInputSchema, buildVegaLiteSpec } from "@/lib/tools";
import type { ChartArtifact, SqlQueryResult } from "@/lib/types";

export interface ChartAgentOutput {
  chart: ChartArtifact | null;
  skippedReason?: string;
  inputTokens: number;
  outputTokens: number;
}

function buildDeterministicChart(
  question: string,
  sqlResult: SqlQueryResult,
): ChartArtifact | null {
  if (sqlResult.rows.length < 2) return null;

  const sample = sqlResult.rows[0];
  const cols = sqlResult.columns;

  const numericCols = cols.filter((c) => typeof sample[c] === "number");
  const dateCol = cols.find(
    (c) =>
      c.includes("date") ||
      c.includes("month") ||
      c === "year_month" ||
      c === "year",
  );
  const categoryCols = cols.filter(
    (c) => !numericCols.includes(c) && c !== dateCol,
  );

  if (numericCols.length === 0) return null;

  const yField =
    numericCols.find((c) => c !== "year" && c !== "yoy_change") ?? numericCols[0];

  // Time-series line chart
  if (dateCol && dateCol !== "year") {
    const colorField = categoryCols[0];
    return buildVegaLiteSpec(
      {
        title: question.length > 64 ? `${question.slice(0, 61)}...` : question,
        description: `Time-series visualization of ${yField} over ${dateCol}${colorField ? ` grouped by ${colorField}` : ""}.`,
        chartType: "line",
        xField: dateCol,
        xType: "ordinal",
        xTitle: dateCol.replace(/_/g, " "),
        yField,
        yTitle: yField.replace(/_/g, " "),
        colorField,
      },
      sqlResult.rows,
    );
  }

  // Categorical bar chart
  const xField = categoryCols[0] ?? dateCol;
  if (!xField) return null;

  const colorField = categoryCols[1] ?? (dateCol === "year" ? "year" : undefined);

  return buildVegaLiteSpec(
    {
      title: question.length > 64 ? `${question.slice(0, 61)}...` : question,
      description: `Comparison of ${yField} across ${xField}.`,
      chartType: "bar",
      xField,
      xType: "nominal",
      xTitle: xField.replace(/_/g, " "),
      yField,
      yTitle: yField.replace(/_/g, " "),
      colorField,
    },
    sqlResult.rows,
  );
}

export async function runChartAgent(params: {
  question: string;
  sqlResults: SqlQueryResult[];
}): Promise<ChartAgentOutput> {
  const { question, sqlResults } = params;
  const primaryResult = sqlResults.find((r) => r.rows.length >= 2);

  if (!primaryResult) {
    return {
      chart: null,
      skippedReason: "Result has fewer than 2 rows; chart skipped.",
      inputTokens: 0,
      outputTokens: 0,
    };
  }

  const fastModel = getLanguageModel("fast");
  if (!fastModel) {
    const chart = buildDeterministicChart(question, primaryResult);
    return {
      chart,
      skippedReason: chart ? undefined : "No chartable numeric/categorical columns.",
      inputTokens: 0,
      outputTokens: 0,
    };
  }

  try {
    const { object, usage } = await generateObject({
      model: fastModel,
      schema: RenderChartInputSchema,
      system: `You are the Chart Agent. Choose the clearest chart encoding (line for time series, bar for category comparisons) using ONLY the exact column names present in the SQL result.`,
      prompt: `User question: ${question}
Columns: ${primaryResult.columns.join(", ")}
Sample rows (first 8):
${JSON.stringify(primaryResult.rows.slice(0, 8), null, 2)}`,
    });

    // Validate that chosen fields actually exist in the SQL result
    if (
      !primaryResult.columns.includes(object.xField) ||
      !primaryResult.columns.includes(object.yField)
    ) {
      const fallback = buildDeterministicChart(question, primaryResult);
      return {
        chart: fallback,
        inputTokens: usage?.promptTokens ?? 0,
        outputTokens: usage?.completionTokens ?? 0,
      };
    }

    const chart = buildVegaLiteSpec(object, primaryResult.rows);
    return {
      chart,
      inputTokens: usage?.promptTokens ?? 0,
      outputTokens: usage?.completionTokens ?? 0,
    };
  } catch {
    // Graceful fallback to deterministic Vega-Lite spec builder
    const fallback = buildDeterministicChart(question, primaryResult);
    return {
      chart: fallback,
      inputTokens: 0,
      outputTokens: 0,
    };
  }
}
