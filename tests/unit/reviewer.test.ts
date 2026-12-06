import { describe, expect, it } from "vitest";
import { compareNumbers } from "@/lib/tools";
import type { SqlQueryResult } from "@/lib/types";

const sampleSqlResult: SqlQueryResult[] = [
  {
    sql: "SELECT country_name, value FROM fct_indicator_observation",
    columns: ["country_name", "value"],
    rows: [
      { country_name: "Brazil", value: 14.25 },
      { country_name: "Mexico", value: 7.5 },
      { country_name: "United States", value: 3.75 },
    ],
    rowCount: 3,
    truncated: false,
    executionMs: 4,
    source: "sqlite",
  },
];

describe("Reviewer Agent — compare_numbers", () => {
  it("approves answers where every number matches SQL output", () => {
    const draft =
      "In 2025, Brazil's policy rate stood at 14.25%, compared to 7.50% in Mexico and 3.75% in the United States (a 10.50 pp spread vs the US).";
    const verdict = compareNumbers(draft, sampleSqlResult);

    expect(verdict.approved).toBe(true);
    expect(verdict.unmatchedClaims).toHaveLength(0);
    expect(verdict.totalNumbersChecked).toBe(4);
  });

  it("rejects answers containing hallucinated numbers", () => {
    const draft =
      "Brazil's policy rate was 14.25%, while Argentina reached 38.90% and Mexico stood at 7.50%.";
    const verdict = compareNumbers(draft, sampleSqlResult);

    expect(verdict.approved).toBe(false);
    expect(verdict.unmatchedClaims.map((u) => u.rawText)).toEqual(["38.90%"]);
  });

  it("ignores ISO dates, quarters, and NCM product codes", () => {
    const draft =
      "Between 2024-01-01 and 2025-12-01 (Q4), NCM 8482.10 tracked 3 rows with Brazil at 14.25%.";
    const verdict = compareNumbers(draft, sampleSqlResult);

    expect(verdict.approved).toBe(true);
  });
});
