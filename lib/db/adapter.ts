import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { Pool } from "pg";
import type { SqlQueryResult, TableSchema } from "../types";
import { validateReadOnlySql } from "./guardrails";
import {
  COUNTRIES,
  GOLD_DDL_SQLITE,
  INDICATORS,
  MONTHLY_SERIES,
  QUARTERLY_SERIES,
  buildDates,
  buildTradeFlows,
} from "./seed-data";

export interface GoldDataAdapter {
  readonly source: "sqlite" | "postgres" | "databricks";
  readonly dialect: string;
  describeSchema(): Promise<TableSchema[]>;
  runQuery(rawSql: string, maxRows?: number): Promise<SqlQueryResult>;
}

const TABLE_DESCRIPTIONS: Record<string, string> = {
  dim_country:
    "Countries in the LATAM Open Lakehouse Gold layer (BRA, MEX, CHL, COL, USA).",
  dim_indicator:
    "Macroeconomic indicators metadata including unit, frequency, and upstream source.",
  dim_date:
    "Calendar dimension (2023-01-01 to 2025-12-01) with year, quarter, month, and year_month.",
  fct_indicator_observation:
    "Normalized macroeconomic indicator observations by country and date (e.g., POLICY_RATE, CPI_YOY, FX_USD, GDP_YOY, UNEMPLOYMENT).",
  fct_trade_flow:
    "Monthly international trade flows (EXPORT/IMPORT) by country, partner_region, NCM product_group, FOB USD millions, and net weight tons.",
};

const COLUMN_DESCRIPTIONS: Record<string, Record<string, string>> = {
  dim_country: {
    country_code: "ISO-3 country code (BRA, MEX, CHL, COL, USA)",
    country_name: "Country display name",
    region: "Geographic region",
    currency_code: "Local currency ISO code",
    is_latam: "1 if Latin American country, 0 otherwise",
  },
  dim_indicator: {
    indicator_code: "Unique code (POLICY_RATE, CPI_YOY, FX_USD, GDP_YOY, UNEMPLOYMENT)",
    indicator_name: "Human-readable indicator description",
    category: "Monetary Policy, Inflation, FX, Activity, Labor",
    unit: "Unit of measure (% p.a., % YoY, LCU/USD, %)",
    frequency: "Monthly or Quarterly",
    source_system: "Public data source (BCB, IBGE, FRED, INEGI, etc.)",
  },
  dim_date: {
    date_key: "ISO date string YYYY-MM-01 (primary key)",
    year: "4-digit calendar year (2023, 2024, 2025)",
    quarter: "Quarter number (1 to 4)",
    month: "Month number (1 to 12)",
    year_month: "Formatted YYYY-MM string",
    is_quarter_end: "1 for Mar/Jun/Sep/Dec, 0 otherwise",
  },
  fct_indicator_observation: {
    observation_id: "Surrogate primary key",
    country_code: "FK to dim_country.country_code",
    indicator_code: "FK to dim_indicator.indicator_code",
    date_key: "FK to dim_date.date_key",
    value: "Numeric observation value in indicator unit",
    yoy_change: "Year-over-year delta vs 12 months prior (nullable for 2023)",
  },
  fct_trade_flow: {
    trade_id: "Surrogate primary key",
    country_code: "FK to dim_country.country_code",
    partner_region: "Trading partner region (Asia, Europe, North America)",
    ncm_code: "NCM / HS product code",
    product_group: "Product category name (Soybeans, Iron Ore, Ball & Roller Bearings, etc.)",
    flow_type: "EXPORT or IMPORT",
    date_key: "FK to dim_date.date_key",
    fob_usd_millions: "Free On Board trade value in USD millions",
    net_weight_tons: "Net shipment weight in metric tons",
  },
};

function ensureSeededSqlite(dbPath: string): void {
  const dir = path.dirname(dbPath);
  if (dir && dir !== "." && !fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }

  const db = new DatabaseSync(dbPath);
  try {
    db.exec(GOLD_DDL_SQLITE);

    const existing = db
      .prepare("SELECT COUNT(*) as cnt FROM dim_country")
      .get() as { cnt: number };
    if (existing.cnt > 0) {
      return;
    }

    db.exec("BEGIN");
    try {
      const insertCountry = db.prepare(
        "INSERT INTO dim_country (country_code, country_name, region, currency_code, is_latam) VALUES (?, ?, ?, ?, ?)",
      );
      for (const c of COUNTRIES) {
        insertCountry.run(c.code, c.name, c.region, c.currency, c.isLatam);
      }

      const insertIndicator = db.prepare(
        "INSERT INTO dim_indicator (indicator_code, indicator_name, category, unit, frequency, source_system) VALUES (?, ?, ?, ?, ?, ?)",
      );
      for (const ind of INDICATORS) {
        insertIndicator.run(
          ind.code,
          ind.name,
          ind.category,
          ind.unit,
          ind.frequency,
          ind.source,
        );
      }

      const dates = buildDates();
      const insertDate = db.prepare(
        "INSERT INTO dim_date (date_key, year, quarter, month, year_month, is_quarter_end) VALUES (?, ?, ?, ?, ?, ?)",
      );
      for (const d of dates) {
        insertDate.run(
          d.dateKey,
          d.year,
          d.quarter,
          d.month,
          d.yearMonth,
          d.isQuarterEnd,
        );
      }

      const insertObs = db.prepare(
        "INSERT INTO fct_indicator_observation (country_code, indicator_code, date_key, value, yoy_change) VALUES (?, ?, ?, ?, ?)",
      );

      for (const s of MONTHLY_SERIES) {
        for (let i = 0; i < s.values.length; i++) {
          const val = s.values[i];
          const prev = i >= 12 ? s.values[i - 12] : null;
          const yoy = prev !== null ? Number((val - prev).toFixed(2)) : null;
          insertObs.run(s.country, s.indicator, dates[i].dateKey, val, yoy);
        }
      }

      const quarterDates = dates.filter((d) => d.isQuarterEnd === 1);
      for (const s of QUARTERLY_SERIES) {
        for (let i = 0; i < s.values.length; i++) {
          const val = s.values[i];
          const prev = i >= 4 ? s.values[i - 4] : null;
          const yoy = prev !== null ? Number((val - prev).toFixed(2)) : null;
          insertObs.run(s.country, s.indicator, quarterDates[i].dateKey, val, yoy);
        }
      }

      const tradeFlows = buildTradeFlows();
      const insertTrade = db.prepare(
        `INSERT INTO fct_trade_flow
          (country_code, partner_region, ncm_code, product_group, flow_type, date_key, fob_usd_millions, net_weight_tons)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      for (const t of tradeFlows) {
        const mm = String(t.month).padStart(2, "0");
        insertTrade.run(
          t.country,
          t.partner,
          t.ncm,
          t.productGroup,
          t.flowType,
          `${t.year}-${mm}-01`,
          t.fobUsdMillions,
          t.netWeightTons,
        );
      }

      db.exec("COMMIT");
    } catch (err) {
      db.exec("ROLLBACK");
      throw err;
    }
  } finally {
    db.close();
  }
}

export class SqliteGoldAdapter implements GoldDataAdapter {
  readonly source = "sqlite" as const;
  readonly dialect = "SQLite (Gold Lakehouse Mirror)";
  private readonly dbPath: string;
  private seeded = false;

  constructor(dbPath?: string) {
    this.dbPath =
      dbPath ??
      path.resolve(process.cwd(), process.env.SQLITE_DB_PATH ?? "./data/latam_gold.sqlite");
  }

  private ensureReady(): void {
    if (!this.seeded) {
      ensureSeededSqlite(this.dbPath);
      this.seeded = true;
    }
  }

  async describeSchema(): Promise<TableSchema[]> {
    this.ensureReady();
    const db = new DatabaseSync(this.dbPath, { readOnly: true });
    try {
      const tables = Object.keys(TABLE_DESCRIPTIONS);
      const schemas: TableSchema[] = [];

      for (const table of tables) {
        const colsRaw = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{
          name: string;
          type: string;
          notnull: number;
          pk: number;
        }>;
        const countRow = db
          .prepare(`SELECT COUNT(*) as cnt FROM ${table}`)
          .get() as { cnt: number };

        const sampleValues: Record<string, string[]> = {};
        if (table === "dim_country") {
          const rows = db
            .prepare("SELECT country_code, country_name FROM dim_country")
            .all() as Array<{ country_code: string; country_name: string }>;
          sampleValues.country_code = rows.map((r) => `${r.country_code} (${r.country_name})`);
        } else if (table === "dim_indicator") {
          const rows = db
            .prepare("SELECT indicator_code, unit FROM dim_indicator")
            .all() as Array<{ indicator_code: string; unit: string }>;
          sampleValues.indicator_code = rows.map((r) => `${r.indicator_code} [${r.unit}]`);
        } else if (table === "fct_trade_flow") {
          const rows = db
            .prepare("SELECT DISTINCT product_group FROM fct_trade_flow ORDER BY product_group")
            .all() as Array<{ product_group: string }>;
          sampleValues.product_group = rows.map((r) => r.product_group);
        }

        schemas.push({
          name: table,
          description: TABLE_DESCRIPTIONS[table] ?? "",
          rowCount: countRow.cnt,
          columns: colsRaw.map((c) => ({
            name: c.name,
            type: c.type,
            description: COLUMN_DESCRIPTIONS[table]?.[c.name] ?? "",
            nullable: c.notnull === 0,
            primaryKey: c.pk === 1,
          })),
          sampleValues: Object.keys(sampleValues).length > 0 ? sampleValues : undefined,
        });
      }
      return schemas;
    } finally {
      db.close();
    }
  }

  async runQuery(rawSql: string, maxRows?: number): Promise<SqlQueryResult> {
    this.ensureReady();
    const validation = validateReadOnlySql(rawSql, maxRows);
    if (!validation.ok) {
      throw new Error(`SQL Guardrail Blocked [${validation.code}]: ${validation.reason}`);
    }

    const start = performance.now();
    // Defense in depth: open SQLite in strict readOnly mode
    const db = new DatabaseSync(this.dbPath, { readOnly: true });
    try {
      const stmt = db.prepare(validation.sanitizedSql);
      const rawRows = stmt.all() as Record<string, unknown>[];
      const rows = rawRows.map((row) => ({ ...row }));
      const columns = rows.length > 0 ? Object.keys(rows[0]) : [];
      const executionMs = Math.round(performance.now() - start);

      return {
        sql: validation.sanitizedSql,
        columns,
        rows,
        rowCount: rows.length,
        truncated: rows.length >= validation.limitApplied,
        executionMs,
        source: "sqlite",
      };
    } finally {
      db.close();
    }
  }
}

export class PostgresGoldAdapter implements GoldDataAdapter {
  readonly source = "postgres" as const;
  readonly dialect = "PostgreSQL (Neon / Gold Lakehouse Mirror)";
  private readonly pool: Pool;

  constructor(connectionString?: string) {
    const url = connectionString ?? process.env.DATABASE_URL;
    if (!url) {
      throw new Error("DATABASE_URL is required when DATA_SOURCE=postgres.");
    }
    this.pool = new Pool({ connectionString: url, max: 5 });
  }

  async describeSchema(): Promise<TableSchema[]> {
    const client = await this.pool.connect();
    try {
      const schemas: TableSchema[] = [];
      for (const table of Object.keys(TABLE_DESCRIPTIONS)) {
        const colRes = await client.query<{
          column_name: string;
          data_type: string;
          is_nullable: string;
        }>(
          `SELECT column_name, data_type, is_nullable
           FROM information_schema.columns
           WHERE table_schema = 'public' AND table_name = $1
           ORDER BY ordinal_position`,
          [table],
        );
        const countRes = await client.query<{ cnt: string }>(
          `SELECT COUNT(*)::text AS cnt FROM "${table}"`,
        );
        schemas.push({
          name: table,
          description: TABLE_DESCRIPTIONS[table] ?? "",
          rowCount: Number.parseInt(countRes.rows[0]?.cnt ?? "0", 10),
          columns: colRes.rows.map((c) => ({
            name: c.column_name,
            type: c.data_type,
            description: COLUMN_DESCRIPTIONS[table]?.[c.column_name] ?? "",
            nullable: c.is_nullable === "YES",
          })),
        });
      }
      return schemas;
    } finally {
      client.release();
    }
  }

  async runQuery(rawSql: string, maxRows?: number): Promise<SqlQueryResult> {
    const validation = validateReadOnlySql(rawSql, maxRows);
    if (!validation.ok) {
      throw new Error(`SQL Guardrail Blocked [${validation.code}]: ${validation.reason}`);
    }
    const timeoutMs = Number(process.env.SQL_TIMEOUT_MS ?? 8000);
    const start = performance.now();
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN TRANSACTION READ ONLY");
      await client.query(`SET LOCAL statement_timeout = ${Math.max(1000, timeoutMs)}`);
      const res = await client.query(validation.sanitizedSql);
      await client.query("COMMIT");

      const executionMs = Math.round(performance.now() - start);
      return {
        sql: validation.sanitizedSql,
        columns: res.fields.map((f) => f.name),
        rows: res.rows,
        rowCount: res.rows.length,
        truncated: res.rows.length >= validation.limitApplied,
        executionMs,
        source: "postgres",
      };
    } catch (err) {
      await client.query("ROLLBACK").catch(() => undefined);
      throw err;
    } finally {
      client.release();
    }
  }
}

export class DatabricksGoldAdapter implements GoldDataAdapter {
  readonly source = "databricks" as const;
  readonly dialect = "Databricks SQL (Unity Catalog Gold)";
  private readonly host: string;
  private readonly token: string;
  private readonly warehouseId: string;
  private readonly catalog: string;
  private readonly schema: string;

  constructor() {
    this.host = (process.env.DATABRICKS_HOST ?? "").replace(/\/$/, "");
    this.token = process.env.DATABRICKS_TOKEN ?? "";
    this.warehouseId = process.env.DATABRICKS_WAREHOUSE_ID ?? "";
    this.catalog = process.env.DATABRICKS_CATALOG ?? "latam_lakehouse";
    this.schema = process.env.DATABRICKS_SCHEMA ?? "gold";

    if (!this.host || !this.token || !this.warehouseId) {
      throw new Error(
        "DATABRICKS_HOST, DATABRICKS_TOKEN, and DATABRICKS_WAREHOUSE_ID are required when DATA_SOURCE=databricks.",
      );
    }
  }

  async describeSchema(): Promise<TableSchema[]> {
    // Return canonical Gold schema metadata; Databricks SQL Warehouse validates tables at query time.
    return Object.entries(TABLE_DESCRIPTIONS).map(([name, description]) => ({
      name,
      description,
      rowCount: -1,
      columns: Object.entries(COLUMN_DESCRIPTIONS[name] ?? {}).map(([col, colDesc]) => ({
        name: col,
        type: "STRING/DOUBLE",
        description: colDesc,
      })),
    }));
  }

  async runQuery(rawSql: string, maxRows?: number): Promise<SqlQueryResult> {
    const validation = validateReadOnlySql(rawSql, maxRows);
    if (!validation.ok) {
      throw new Error(`SQL Guardrail Blocked [${validation.code}]: ${validation.reason}`);
    }

    const start = performance.now();
    const response = await fetch(`${this.host}/api/2.0/sql/statements`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${this.token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        warehouse_id: this.warehouseId,
        catalog: this.catalog,
        schema: this.schema,
        statement: validation.sanitizedSql,
        wait_timeout: "15s",
        disposition: "INLINE",
        format: "JSON_ARRAY",
      }),
    });

    if (!response.ok) {
      const body = await response.text();
      throw new Error(`Databricks SQL API error (${response.status}): ${body}`);
    }

    const data = (await response.json()) as {
      status?: { state?: string; error?: { message?: string } };
      manifest?: { schema?: { columns?: Array<{ name: string }> } };
      result?: { data_array?: unknown[][] };
    };

    if (data.status?.state !== "SUCCEEDED") {
      throw new Error(
        `Databricks query did not succeed (${data.status?.state}): ${data.status?.error?.message ?? "Unknown error"}`,
      );
    }

    const columns = data.manifest?.schema?.columns?.map((c) => c.name) ?? [];
    const dataArray = data.result?.data_array ?? [];
    const rows = dataArray.map((arr) => {
      const obj: Record<string, unknown> = {};
      columns.forEach((col, idx) => {
        obj[col] = arr[idx];
      });
      return obj;
    });

    return {
      sql: validation.sanitizedSql,
      columns,
      rows,
      rowCount: rows.length,
      truncated: rows.length >= validation.limitApplied,
      executionMs: Math.round(performance.now() - start),
      source: "databricks",
    };
  }
}

let cachedAdapter: GoldDataAdapter | null = null;

export function getGoldDataAdapter(): GoldDataAdapter {
  if (cachedAdapter) return cachedAdapter;

  const source = (process.env.DATA_SOURCE ?? "sqlite").toLowerCase();
  if (source === "databricks") {
    cachedAdapter = new DatabricksGoldAdapter();
  } else if (source === "postgres") {
    cachedAdapter = new PostgresGoldAdapter();
  } else {
    cachedAdapter = new SqliteGoldAdapter();
  }
  return cachedAdapter;
}
