import { z } from "zod";
import type {
  ChartArtifact,
  NumberClaimCheck,
  ReviewVerdict,
  SqlQueryResult,
} from "@/lib/types";

export const RunSqlInputSchema = z.object({
  sql: z
    .string()
    .min(6)
    .describe("Read-only SELECT or WITH SQL query against the Gold schema."),
  purpose: z
    .string()
    .optional()
    .describe("Short explanation of what this query answers."),
});

export const RenderChartInputSchema = z.object({
  title: z.string().min(2),
  description: z.string().min(2),
  chartType: z.enum(["line", "bar", "area", "scatter"]),
  xField: z.string(),
  xType: z.enum(["temporal", "nominal", "ordinal", "quantitative"]),
  xTitle: z.string().optional(),
  yField: z.string(),
  yTitle: z.string().optional(),
  colorField: z.string().optional(),
});

export type RenderChartInput = z.infer<typeof RenderChartInputSchema>;

/**
 * Build a validated, responsive Vega-Lite v5 specification from SQL rows.
 */
export function buildVegaLiteSpec(
  input: RenderChartInput,
  rows: Record<string, unknown>[],
): ChartArtifact {
  const markMap: Record<RenderChartInput["chartType"], Record<string, unknown>> = {
    line: { type: "line", point: { filled: true, size: 50 }, strokeWidth: 2.5 },
    bar: { type: "bar", cornerRadiusTopLeft: 4, cornerRadiusTopRight: 4 },
    area: { type: "area", line: true, opacity: 0.35 },
    scatter: { type: "point", filled: true, size: 75 },
  };

  const encoding: Record<string, unknown> = {
    x: {
      field: input.xField,
      type: input.xType,
      title: input.xTitle ?? input.xField,
      axis: {
        labelColor: "#94a3b8",
        titleColor: "#cbd5e1",
        gridColor: "#1e293b",
        labelAngle: input.xType === "nominal" ? -25 : 0,
      },
    },
    y: {
      field: input.yField,
      type: "quantitative",
      title: input.yTitle ?? input.yField,
      axis: {
        labelColor: "#94a3b8",
        titleColor: "#cbd5e1",
        gridColor: "#1e293b",
      },
    },
    tooltip: [
      { field: input.xField, type: input.xType },
      { field: input.yField, type: "quantitative", format: ",.2f" },
      ...(input.colorField ? [{ field: input.colorField, type: "nominal" }] : []),
    ],
  };

  if (input.colorField) {
    encoding.color = {
      field: input.colorField,
      type: "nominal",
      legend: {
        labelColor: "#cbd5e1",
        titleColor: "#e2e8f0",
        orient: "top",
      },
    };
  } else {
    encoding.color = { value: "#38bdf8" };
  }

  const spec: Record<string, unknown> = {
    $schema: "https://vega.github.io/schema/vega-lite/v5.json",
    background: "transparent",
    width: "container",
    height: 300,
    padding: { left: 8, right: 12, top: 12, bottom: 8 },
    data: { values: rows.slice(0, 200) },
    mark: markMap[input.chartType],
    encoding,
    config: {
      view: { stroke: "transparent" },
      font: "Inter, ui-sans-serif, system-ui, sans-serif",
    },
  };

  return {
    title: input.title,
    description: input.description,
    chartType: input.chartType,
    vegaLiteSpec: spec,
  };
}

/**
 * Extract numeric values from SQL results plus common derived summary statistics
 * (min, max, avg, sum, row count, and pairwise deltas within each numeric column).
 */
export function collectGroundedNumbers(sqlResults: SqlQueryResult[]): number[] {
  const numbers = new Set<number>();

  for (const res of sqlResults) {
    numbers.add(res.rowCount);
    const colBuckets = new Map<string, number[]>();

    for (const row of res.rows) {
      for (const [col, val] of Object.entries(row)) {
        if (typeof val === "number" && Number.isFinite(val)) {
          numbers.add(val);
          numbers.add(Math.abs(val));
          const bucket = colBuckets.get(col) ?? [];
          bucket.push(val);
          colBuckets.set(col, bucket);
        } else if (typeof val === "string" && /^-?\d+(\.\d+)?$/.test(val.trim())) {
          const parsed = Number.parseFloat(val.trim());
          if (Number.isFinite(parsed)) {
            numbers.add(parsed);
            numbers.add(Math.abs(parsed));
            const bucket = colBuckets.get(col) ?? [];
            bucket.push(parsed);
            colBuckets.set(col, bucket);
          }
        }
      }
    }

    // Include basic derived aggregates per numeric column so legitimate summaries pass
    for (const vals of colBuckets.values()) {
      if (vals.length === 0) continue;
      const sum = vals.reduce((a, b) => a + b, 0);
      const avg = sum / vals.length;
      const min = Math.min(...vals);
      const max = Math.max(...vals);
      const first = vals[0];
      const last = vals[vals.length - 1];

      for (const derived of [
        sum,
        avg,
        min,
        max,
        max - min,
        last - first,
        Math.abs(last - first),
      ]) {
        if (Number.isFinite(derived)) {
          numbers.add(derived);
          numbers.add(Math.abs(derived));
        }
      }

      if (first !== 0) {
        const pctChange = ((last - first) / Math.abs(first)) * 100;
        numbers.add(pctChange);
        numbers.add(Math.abs(pctChange));
      }

      // Pairwise differences for small result sets (e.g. comparing 2-10 countries/products)
      if (vals.length <= 12) {
        for (let i = 0; i < vals.length; i++) {
          for (let j = i + 1; j < vals.length; j++) {
            const diff = Math.abs(vals[i] - vals[j]);
            numbers.add(diff);
          }
        }
      }
    }
  }

  return Array.from(numbers);
}

/**
 * Extract quantitative numeric claims from natural language text while ignoring:
 * - Calendar years (2020-2030), ISO dates (2024-03-01), quarters (Q1..Q4)
 * - NCM product codes (e.g. 8482.10, 1201.90)
 * - Markdown list numbers (e.g. "1. ", "2. ")
 */
export function extractNumericClaims(text: string): Array<{ rawText: string; value: number }> {
  // Remove markdown code blocks, ISO dates, YYYY-MM, quarters, and NCM codes before scanning
  const cleaned = text
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/\b\d{4}-\d{2}(?:-\d{2})?\b/g, " ")
    .replace(/\bQ[1-4]\b/gi, " ")
    .replace(/\bNCM\s*\d{4}\.\d{2}\b/gi, " ")
    .replace(/^\s*\d+\.\s+/gm, " ");

  const claims: Array<{ rawText: string; value: number }> = [];
  const regex =
    /(?<![A-Za-z0-9_])(-?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?)(%?)(?![A-Za-z0-9_])/g;
  let match: RegExpExecArray | null;

  while ((match = regex.exec(cleaned)) !== null) {
    const rawNum = match[1];
    const suffix = match[2] ?? "";
    const normalized = rawNum.replace(/,/g, "");
    const value = Number.parseFloat(normalized);

    if (!Number.isFinite(value)) continue;

    // Ignore bare calendar years (e.g. 2023, 2024, 2025) when not formatted as % or decimals
    if (!suffix && !rawNum.includes(".") && value >= 2020 && value <= 2030) {
      continue;
    }

    claims.push({
      rawText: `${rawNum}${suffix}`,
      value,
    });
  }

  return claims;
}

/**
 * Deterministic number verification tool (`compare_numbers`):
 * Cross-checks every numeric claim in the assistant's draft answer against
 * the exact numbers returned by the SQL Agent.
 */
export function compareNumbers(
  draftAnswer: string,
  sqlResults: SqlQueryResult[],
  options?: { absTolerance?: number; relTolerance?: number },
): ReviewVerdict {
  const absTol = options?.absTolerance ?? 0.05;
  const relTol = options?.relTolerance ?? 0.01; // 1% tolerance for rounding

  const grounded = collectGroundedNumbers(sqlResults);
  const claims = extractNumericClaims(draftAnswer);

  const checks: NumberClaimCheck[] = claims.map((claim) => {
    let bestMatch: number | undefined;
    let bestDiff = Number.POSITIVE_INFINITY;

    for (const candidate of grounded) {
      const diff = Math.abs(claim.value - candidate);
      const allowed = Math.max(absTol, Math.abs(candidate) * relTol);
      if (diff <= allowed && diff < bestDiff) {
        bestDiff = diff;
        bestMatch = candidate;
      }
    }

    if (bestMatch !== undefined) {
      return {
        rawText: claim.rawText,
        value: claim.value,
        matched: true,
        matchedSqlValue: bestMatch,
        toleranceUsed: Number(bestDiff.toFixed(4)),
      };
    }

    return {
      rawText: claim.rawText,
      value: claim.value,
      matched: false,
    };
  });

  const unmatchedClaims = checks.filter((c) => !c.matched);
  const approved = unmatchedClaims.length === 0;

  return {
    approved,
    totalNumbersChecked: checks.length,
    matchedCount: checks.length - unmatchedClaims.length,
    unmatchedClaims,
    allClaims: checks,
    corrected: false,
    notes: approved
      ? checks.length === 0
        ? "No numeric claims required verification."
        : `All ${checks.length}/${checks.length} numeric claims verified against SQL output.`
      : `Rejected: ${unmatchedClaims.length} numeric claim(s) not grounded in SQL results (${unmatchedClaims
          .map((u) => u.rawText)
          .join(", ")}).`,
  };
}
