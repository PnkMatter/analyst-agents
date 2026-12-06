import { describe, expect, it } from "vitest";
import { validateReadOnlySql } from "@/lib/db/guardrails";

describe("SQL Read-Only Guardrails", () => {
  it("allows a clean SELECT query and appends default LIMIT", () => {
    const res = validateReadOnlySql(
      "SELECT country_code, country_name FROM dim_country ORDER BY country_code",
      150,
    );
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.sanitizedSql).toContain("LIMIT 150");
      expect(res.tablesReferenced).toEqual(["dim_country"]);
    }
  });

  it("caps excessive LIMIT values to maxRows", () => {
    const res = validateReadOnlySql(
      "SELECT * FROM fct_indicator_observation LIMIT 99999",
      200,
    );
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.limitApplied).toBe(200);
      expect(res.sanitizedSql).toContain("LIMIT 200");
    }
  });

  it("allows CTE (WITH) queries referencing Gold tables", () => {
    const res = validateReadOnlySql(`
      WITH latest AS (
        SELECT country_code, MAX(date_key) AS max_dt
        FROM fct_indicator_observation
        GROUP BY country_code
      )
      SELECT l.country_code, c.country_name, l.max_dt
      FROM latest l
      JOIN dim_country c ON c.country_code = l.country_code
    `);
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.tablesReferenced).toContain("fct_indicator_observation");
      expect(res.tablesReferenced).toContain("dim_country");
      expect(res.tablesReferenced).not.toContain("latest");
    }
  });

  it("blocks DDL/DML statements", () => {
    const destructive = [
      "DROP TABLE dim_country",
      "DELETE FROM fct_indicator_observation WHERE 1=1",
      "UPDATE dim_country SET country_name = 'Hacked'",
      "INSERT INTO dim_country VALUES ('XXX','X','X','X',0)",
      "PRAGMA table_info(dim_country)",
      "ATTACH DATABASE '/tmp/x.db' AS hacked",
    ];
    for (const sql of destructive) {
      const res = validateReadOnlySql(sql);
      expect(res.ok).toBe(false);
    }
  });

  it("blocks stacked queries / SQL injection via semicolon", () => {
    const res = validateReadOnlySql(
      "SELECT * FROM dim_country; DROP TABLE dim_country;",
    );
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.code).toBe("MULTIPLE_STATEMENTS");
    }
  });

  it("blocks queries targeting non-Gold tables such as sqlite_master", () => {
    const res = validateReadOnlySql("SELECT name FROM sqlite_master WHERE type='table'");
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.code).toBe("DISALLOWED_TABLE");
    }
  });

  it("strips SQL comments before validation", () => {
    const res = validateReadOnlySql(`
      -- harmless comment
      SELECT country_name /* inline comment */ FROM dim_country
    `);
    expect(res.ok).toBe(true);
  });
});
