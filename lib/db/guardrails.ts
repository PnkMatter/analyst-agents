export const ALLOWED_GOLD_TABLES = [
  "dim_country",
  "dim_indicator",
  "dim_date",
  "fct_indicator_observation",
  "fct_trade_flow",
] as const;

export type AllowedGoldTable = (typeof ALLOWED_GOLD_TABLES)[number];

const FORBIDDEN_KEYWORDS = [
  "INSERT",
  "UPDATE",
  "DELETE",
  "DROP",
  "ALTER",
  "TRUNCATE",
  "CREATE",
  "REPLACE",
  "MERGE",
  "GRANT",
  "REVOKE",
  "EXEC",
  "EXECUTE",
  "CALL",
  "PRAGMA",
  "ATTACH",
  "DETACH",
  "VACUUM",
  "REINDEX",
  "COPY",
  "LOAD",
  "OUTFILE",
  "DUMPFILE",
  "PG_SLEEP",
  "DBLINK",
  "LO_IMPORT",
  "LO_EXPORT",
  "INTO",
] as const;

export interface SqlValidationSuccess {
  ok: true;
  sanitizedSql: string;
  limitApplied: number;
  tablesReferenced: string[];
}

export interface SqlValidationFailure {
  ok: false;
  code:
    | "EMPTY_SQL"
    | "MULTIPLE_STATEMENTS"
    | "NOT_READ_ONLY"
    | "FORBIDDEN_KEYWORD"
    | "DISALLOWED_TABLE"
    | "INVALID_LIMIT";
  reason: string;
}

export type SqlValidationResult = SqlValidationSuccess | SqlValidationFailure;

/**
 * Strip single-line (--) and block (/* * /) SQL comments while preserving string literals.
 */
export function stripSqlComments(sql: string): string {
  let out = "";
  let i = 0;
  let inSingleQuote = false;
  let inDoubleQuote = false;

  while (i < sql.length) {
    const ch = sql[i];
    const next = sql[i + 1];

    if (!inDoubleQuote && ch === "'") {
      out += ch;
      if (inSingleQuote && next === "'") {
        out += next;
        i += 2;
        continue;
      }
      inSingleQuote = !inSingleQuote;
      i += 1;
      continue;
    }

    if (!inSingleQuote && ch === '"') {
      out += ch;
      inDoubleQuote = !inDoubleQuote;
      i += 1;
      continue;
    }

    if (!inSingleQuote && !inDoubleQuote) {
      if (ch === "-" && next === "-") {
        i += 2;
        while (i < sql.length && sql[i] !== "\n") i += 1;
        out += " ";
        continue;
      }
      if (ch === "/" && next === "*") {
        i += 2;
        while (i < sql.length && !(sql[i] === "*" && sql[i + 1] === "/")) {
          i += 1;
        }
        i += 2;
        out += " ";
        continue;
      }
    }

    out += ch;
    i += 1;
  }

  return out;
}

/**
 * Replace string literals with empty placeholders so keyword & table checks
 * cannot be fooled or false-positived by quoted values.
 */
function maskStringLiterals(sql: string): string {
  return sql.replace(/'(?:''|[^'])*'/g, "''");
}

function extractCteNames(maskedSql: string): Set<string> {
  const names = new Set<string>();
  const cteRegex = /(?:WITH|,)\s+([a-zA-Z_][a-zA-Z0-9_]*)\s+AS\s*\(/gi;
  let match: RegExpExecArray | null;
  while ((match = cteRegex.exec(maskedSql)) !== null) {
    names.add(match[1].toLowerCase());
  }
  return names;
}

function extractReferencedTables(maskedSql: string): string[] {
  const cteNames = extractCteNames(maskedSql);
  const tables = new Set<string>();
  // Matches FROM table_name or JOIN schema.table_name (ignoring subqueries starting with '(')
  const tableRegex =
    /\b(?:FROM|JOIN)\s+(?!\()(?:"?([a-zA-Z_][a-zA-Z0-9_]*)"?\.)?"?([a-zA-Z_][a-zA-Z0-9_]*)"?/gi;
  let match: RegExpExecArray | null;
  while ((match = tableRegex.exec(maskedSql)) !== null) {
    const tableName = match[2].toLowerCase();
    if (!cteNames.has(tableName)) {
      tables.add(tableName);
    }
  }
  return Array.from(tables);
}

/**
 * Enforce strict read-only SQL guardrails before executing against any Gold adapter.
 */
export function validateReadOnlySql(
  rawSql: string,
  maxRows = Number(process.env.SQL_MAX_ROWS ?? 200),
): SqlValidationResult {
  const safeMaxRows = Number.isFinite(maxRows) && maxRows > 0 ? Math.min(maxRows, 1000) : 200;

  if (!rawSql || !rawSql.trim()) {
    return {
      ok: false,
      code: "EMPTY_SQL",
      reason: "SQL query cannot be empty.",
    };
  }

  const withoutComments = stripSqlComments(rawSql).trim();
  // Allow a single optional trailing semicolon
  const trimmed = withoutComments.replace(/;\s*$/, "").trim();

  if (!trimmed) {
    return {
      ok: false,
      code: "EMPTY_SQL",
      reason: "SQL query contains only comments or whitespace.",
    };
  }

  const masked = maskStringLiterals(trimmed);

  // Reject stacked / multiple SQL statements
  if (masked.includes(";")) {
    return {
      ok: false,
      code: "MULTIPLE_STATEMENTS",
      reason: "Multiple SQL statements are not allowed.",
    };
  }

  // Must start with SELECT or WITH
  if (!/^(SELECT|WITH)\b/i.test(masked)) {
    return {
      ok: false,
      code: "NOT_READ_ONLY",
      reason: "Only read-only SELECT or WITH (CTE) queries are permitted.",
    };
  }

  // Block forbidden DDL/DML/system keywords
  for (const kw of FORBIDDEN_KEYWORDS) {
    const re = new RegExp(`\\b${kw}\\b`, "i");
    if (re.test(masked)) {
      return {
        ok: false,
        code: "FORBIDDEN_KEYWORD",
        reason: `Forbidden SQL keyword detected: ${kw}.`,
      };
    }
  }

  // Allowlist tables against Gold schema
  const tablesReferenced = extractReferencedTables(masked);
  const allowedSet = new Set<string>(ALLOWED_GOLD_TABLES);
  for (const tbl of tablesReferenced) {
    if (!allowedSet.has(tbl)) {
      return {
        ok: false,
        code: "DISALLOWED_TABLE",
        reason: `Table "${tbl}" is not in the Gold schema allowlist (${ALLOWED_GOLD_TABLES.join(", ")}).`,
      };
    }
  }

  // Enforce or cap trailing LIMIT
  const limitMatch = /\bLIMIT\s+(\d+)\s*(?:OFFSET\s+\d+\s*)?$/i.exec(trimmed);
  let sanitizedSql = trimmed;
  let limitApplied = safeMaxRows;

  if (limitMatch) {
    const requestedLimit = Number.parseInt(limitMatch[1], 10);
    if (!Number.isFinite(requestedLimit) || requestedLimit < 1) {
      return {
        ok: false,
        code: "INVALID_LIMIT",
        reason: "LIMIT must be a positive integer.",
      };
    }
    if (requestedLimit > safeMaxRows) {
      sanitizedSql = trimmed.replace(
        /\bLIMIT\s+\d+(\s*(?:OFFSET\s+\d+\s*)?)$/i,
        `LIMIT ${safeMaxRows}$1`,
      );
      limitApplied = safeMaxRows;
    } else {
      limitApplied = requestedLimit;
    }
  } else {
    sanitizedSql = `${trimmed}\nLIMIT ${safeMaxRows}`;
    limitApplied = safeMaxRows;
  }

  return {
    ok: true,
    sanitizedSql,
    limitApplied,
    tablesReferenced,
  };
}
