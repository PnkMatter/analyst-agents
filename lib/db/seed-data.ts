/**
 * Seed dataset mirroring Project 1 (LATAM Open Lakehouse) Gold star schema:
 * - dim_country
 * - dim_indicator
 * - dim_date
 * - fct_indicator_observation
 * - fct_trade_flow
 *
 * Uses realistic public-domain macroeconomic trajectories (2023-01 to 2025-12)
 * inspired by BCB SGS, IBGE SIDRA, FRED, INEGI, and ComexStat.
 */

export const GOLD_DDL_SQLITE = `
CREATE TABLE IF NOT EXISTS dim_country (
  country_code TEXT PRIMARY KEY,
  country_name TEXT NOT NULL,
  region TEXT NOT NULL,
  currency_code TEXT NOT NULL,
  is_latam INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS dim_indicator (
  indicator_code TEXT PRIMARY KEY,
  indicator_name TEXT NOT NULL,
  category TEXT NOT NULL,
  unit TEXT NOT NULL,
  frequency TEXT NOT NULL,
  source_system TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS dim_date (
  date_key TEXT PRIMARY KEY,
  year INTEGER NOT NULL,
  quarter INTEGER NOT NULL,
  month INTEGER NOT NULL,
  year_month TEXT NOT NULL,
  is_quarter_end INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS fct_indicator_observation (
  observation_id INTEGER PRIMARY KEY AUTOINCREMENT,
  country_code TEXT NOT NULL REFERENCES dim_country(country_code),
  indicator_code TEXT NOT NULL REFERENCES dim_indicator(indicator_code),
  date_key TEXT NOT NULL REFERENCES dim_date(date_key),
  value REAL NOT NULL,
  yoy_change REAL,
  UNIQUE(country_code, indicator_code, date_key)
);

CREATE TABLE IF NOT EXISTS fct_trade_flow (
  trade_id INTEGER PRIMARY KEY AUTOINCREMENT,
  country_code TEXT NOT NULL REFERENCES dim_country(country_code),
  partner_region TEXT NOT NULL,
  ncm_code TEXT NOT NULL,
  product_group TEXT NOT NULL,
  flow_type TEXT NOT NULL,
  date_key TEXT NOT NULL REFERENCES dim_date(date_key),
  fob_usd_millions REAL NOT NULL,
  net_weight_tons REAL NOT NULL
);
`;

export const COUNTRIES = [
  { code: "BRA", name: "Brazil", region: "South America", currency: "BRL", isLatam: 1 },
  { code: "MEX", name: "Mexico", region: "North America", currency: "MXN", isLatam: 1 },
  { code: "CHL", name: "Chile", region: "South America", currency: "CLP", isLatam: 1 },
  { code: "COL", name: "Colombia", region: "South America", currency: "COP", isLatam: 1 },
  { code: "USA", name: "United States", region: "North America", currency: "USD", isLatam: 0 },
] as const;

export const INDICATORS = [
  {
    code: "POLICY_RATE",
    name: "Central Bank Policy Rate (Selic / Banxico / Fed Funds / TPM)",
    category: "Monetary Policy",
    unit: "% p.a.",
    frequency: "Monthly",
    source: "BCB / Banxico / FRED / BCCh / BanRep",
  },
  {
    code: "CPI_YOY",
    name: "Consumer Price Inflation (IPCA / CPI YoY)",
    category: "Inflation",
    unit: "% YoY",
    frequency: "Monthly",
    source: "BCB / INEGI / FRED / INE / DANE",
  },
  {
    code: "FX_USD",
    name: "Exchange Rate vs USD (Local Currency per 1 USD)",
    category: "FX",
    unit: "LCU/USD",
    frequency: "Monthly",
    source: "BCB / Banxico / FRED",
  },
  {
    code: "GDP_YOY",
    name: "Real GDP Growth (YoY)",
    category: "Activity",
    unit: "% YoY",
    frequency: "Quarterly",
    source: "IBGE / INEGI / BEA / BCCh / DANE",
  },
  {
    code: "UNEMPLOYMENT",
    name: "Unemployment Rate",
    category: "Labor",
    unit: "%",
    frequency: "Quarterly",
    source: "IBGE PNAD / INEGI / BLS",
  },
] as const;

export interface MonthlySeries {
  country: string;
  indicator: string;
  values: number[]; // 36 months: 2023-01 to 2025-12
}

// 36 monthly points: 2023 (12), 2024 (12), 2025 (12)
export const MONTHLY_SERIES: MonthlySeries[] = [
  // Brazil Policy Rate (Selic)
  {
    country: "BRA",
    indicator: "POLICY_RATE",
    values: [
      13.75, 13.75, 13.75, 13.75, 13.75, 13.75, 13.75, 13.25, 12.75, 12.75, 12.25, 11.75,
      11.25, 11.25, 10.75, 10.75, 10.50, 10.50, 10.50, 10.50, 10.75, 10.75, 11.25, 12.25,
      13.25, 13.25, 14.25, 14.25, 14.75, 14.75, 15.00, 15.00, 15.00, 14.75, 14.50, 14.25,
    ],
  },
  // Mexico Policy Rate (Banxico)
  {
    country: "MEX",
    indicator: "POLICY_RATE",
    values: [
      10.50, 11.00, 11.25, 11.25, 11.25, 11.25, 11.25, 11.25, 11.25, 11.25, 11.25, 11.25,
      11.25, 11.25, 11.00, 11.00, 11.00, 11.00, 11.00, 10.75, 10.50, 10.50, 10.25, 10.00,
      10.00, 9.50, 9.00, 9.00, 8.50, 8.50, 8.25, 8.00, 7.75, 7.75, 7.50, 7.50,
    ],
  },
  // Chile Policy Rate (TPM)
  {
    country: "CHL",
    indicator: "POLICY_RATE",
    values: [
      11.25, 11.25, 11.25, 11.25, 11.25, 11.25, 10.25, 10.25, 9.50, 9.00, 9.00, 8.25,
      7.25, 7.25, 6.50, 6.50, 6.00, 5.75, 5.75, 5.75, 5.50, 5.25, 5.25, 5.00,
      5.00, 5.00, 5.00, 4.75, 4.75, 4.75, 4.50, 4.50, 4.50, 4.50, 4.25, 4.25,
    ],
  },
  // Colombia Policy Rate (BanRep)
  {
    country: "COL",
    indicator: "POLICY_RATE",
    values: [
      12.75, 12.75, 13.00, 13.25, 13.25, 13.25, 13.25, 13.25, 13.25, 13.25, 13.25, 13.00,
      12.75, 12.75, 12.25, 11.75, 11.75, 11.25, 10.75, 10.75, 10.25, 9.75, 9.75, 9.50,
      9.50, 9.50, 9.25, 9.25, 9.00, 8.75, 8.75, 8.50, 8.50, 8.25, 8.25, 8.00,
    ],
  },
  // US Fed Funds Rate
  {
    country: "USA",
    indicator: "POLICY_RATE",
    values: [
      4.50, 4.75, 5.00, 5.00, 5.25, 5.25, 5.50, 5.50, 5.50, 5.50, 5.50, 5.50,
      5.50, 5.50, 5.50, 5.50, 5.50, 5.50, 5.50, 5.50, 5.00, 5.00, 4.75, 4.50,
      4.50, 4.50, 4.50, 4.50, 4.50, 4.25, 4.25, 4.25, 4.00, 4.00, 3.75, 3.75,
    ],
  },
  // Brazil IPCA YoY
  {
    country: "BRA",
    indicator: "CPI_YOY",
    values: [
      5.77, 5.60, 4.65, 4.18, 3.94, 3.16, 3.99, 4.61, 5.19, 4.82, 4.68, 4.62,
      4.51, 4.50, 3.93, 3.69, 3.93, 4.23, 4.50, 4.24, 4.42, 4.76, 4.87, 4.83,
      4.56, 5.06, 5.48, 5.53, 5.32, 5.18, 5.05, 4.91, 4.78, 4.65, 4.52, 4.40,
    ],
  },
  // Mexico CPI YoY
  {
    country: "MEX",
    indicator: "CPI_YOY",
    values: [
      7.91, 7.62, 6.85, 6.25, 5.84, 5.06, 4.79, 4.64, 4.45, 4.26, 4.32, 4.66,
      4.88, 4.40, 4.42, 4.65, 4.69, 4.98, 5.57, 4.99, 4.58, 4.76, 4.55, 4.21,
      3.59, 3.77, 3.80, 3.93, 4.12, 4.05, 3.88, 3.74, 3.65, 3.61, 3.55, 3.48,
    ],
  },
  // Chile CPI YoY
  {
    country: "CHL",
    indicator: "CPI_YOY",
    values: [
      12.30, 11.90, 11.10, 9.90, 8.70, 7.60, 6.50, 5.30, 5.10, 5.00, 4.80, 3.90,
      3.80, 4.50, 3.70, 4.00, 4.10, 4.20, 4.60, 4.70, 4.10, 4.70, 4.20, 4.50,
      4.90, 4.70, 4.60, 4.40, 4.20, 4.00, 3.85, 3.70, 3.55, 3.45, 3.35, 3.25,
    ],
  },
  // Colombia CPI YoY
  {
    country: "COL",
    indicator: "CPI_YOY",
    values: [
      13.25, 13.28, 13.34, 12.82, 12.36, 12.13, 11.78, 11.43, 10.99, 10.48, 10.15, 9.28,
      8.35, 7.74, 7.36, 7.16, 7.16, 7.18, 6.86, 6.12, 5.81, 5.41, 5.20, 5.20,
      5.22, 5.28, 5.09, 4.95, 4.82, 4.68, 4.55, 4.42, 4.30, 4.18, 4.05, 3.95,
    ],
  },
  // US CPI YoY
  {
    country: "USA",
    indicator: "CPI_YOY",
    values: [
      6.41, 6.04, 4.98, 4.93, 4.05, 2.97, 3.18, 3.67, 3.70, 3.24, 3.14, 3.35,
      3.09, 3.15, 3.48, 3.36, 3.27, 2.97, 2.89, 2.53, 2.44, 2.60, 2.75, 2.89,
      3.00, 2.82, 2.65, 2.55, 2.48, 2.42, 2.38, 2.35, 2.30, 2.28, 2.25, 2.20,
    ],
  },
  // Brazil FX USD/BRL
  {
    country: "BRA",
    indicator: "FX_USD",
    values: [
      5.20, 5.17, 5.21, 5.02, 4.98, 4.85, 4.80, 4.90, 4.94, 5.06, 4.90, 4.89,
      4.91, 4.96, 4.98, 5.13, 5.14, 5.39, 5.54, 5.55, 5.54, 5.62, 5.81, 6.10,
      6.02, 5.77, 5.74, 5.82, 5.71, 5.65, 5.58, 5.52, 5.48, 5.55, 5.60, 5.54,
    ],
  },
  // Mexico FX USD/MXN
  {
    country: "MEX",
    indicator: "FX_USD",
    values: [
      18.98, 18.60, 18.35, 18.08, 17.72, 17.24, 16.92, 16.98, 17.30, 18.05, 17.38, 17.18,
      17.08, 17.09, 16.78, 16.82, 16.80, 18.21, 18.12, 19.15, 19.62, 19.72, 20.34, 20.28,
      20.55, 20.42, 20.18, 19.95, 19.70, 19.55, 19.40, 19.32, 19.25, 19.38, 19.45, 19.30,
    ],
  },
  // Chile FX USD/CLP
  {
    country: "CHL",
    indicator: "FX_USD",
    values: [
      826, 799, 807, 803, 797, 798, 816, 861, 886, 922, 886, 875,
      912, 964, 969, 954, 922, 929, 936, 930, 924, 938, 974, 984,
      996, 965, 945, 952, 940, 932, 928, 920, 915, 918, 922, 916,
    ],
  },
];

// Quarterly indicators (12 quarters: 2023-Q1 to 2025-Q4, stored on quarter-end months 03, 06, 09, 12)
export const QUARTERLY_SERIES: MonthlySeries[] = [
  {
    country: "BRA",
    indicator: "GDP_YOY",
    values: [4.2, 3.5, 2.0, 2.1, 2.5, 3.3, 4.0, 3.6, 2.9, 2.5, 2.2, 2.1],
  },
  {
    country: "MEX",
    indicator: "GDP_YOY",
    values: [3.6, 3.5, 3.4, 2.4, 1.5, 2.1, 1.6, 0.8, 0.9, 1.2, 1.4, 1.6],
  },
  {
    country: "CHL",
    indicator: "GDP_YOY",
    values: [0.3, -0.4, 0.6, 0.4, 2.5, 1.6, 2.3, 4.0, 2.4, 2.3, 2.2, 2.4],
  },
  {
    country: "COL",
    indicator: "GDP_YOY",
    values: [2.7, 0.4, -0.6, 0.3, 0.9, 2.1, 2.0, 2.3, 2.5, 2.6, 2.7, 2.8],
  },
  {
    country: "USA",
    indicator: "GDP_YOY",
    values: [2.3, 2.8, 3.2, 3.2, 2.9, 3.0, 2.7, 2.5, 2.1, 2.0, 2.2, 2.3],
  },
  {
    country: "BRA",
    indicator: "UNEMPLOYMENT",
    values: [8.8, 8.0, 7.7, 7.4, 7.9, 6.9, 6.4, 6.2, 6.8, 6.5, 6.3, 6.1],
  },
  {
    country: "MEX",
    indicator: "UNEMPLOYMENT",
    values: [2.7, 2.8, 2.9, 2.7, 2.5, 2.7, 2.9, 2.6, 2.6, 2.7, 2.8, 2.7],
  },
  {
    country: "USA",
    indicator: "UNEMPLOYMENT",
    values: [3.5, 3.6, 3.8, 3.7, 3.8, 4.1, 4.1, 4.1, 4.1, 4.2, 4.1, 4.0],
  },
];

export interface TradeSeedRow {
  country: string;
  partner: string;
  ncm: string;
  productGroup: string;
  flowType: "EXPORT" | "IMPORT";
  year: number;
  month: number;
  fobUsdMillions: number;
  netWeightTons: number;
}

export function buildDates(): Array<{
  dateKey: string;
  year: number;
  quarter: number;
  month: number;
  yearMonth: string;
  isQuarterEnd: number;
}> {
  const rows = [];
  for (let year = 2023; year <= 2025; year++) {
    for (let month = 1; month <= 12; month++) {
      const mm = String(month).padStart(2, "0");
      const dateKey = `${year}-${mm}-01`;
      const quarter = Math.ceil(month / 3);
      const isQuarterEnd = month % 3 === 0 ? 1 : 0;
      rows.push({
        dateKey,
        year,
        quarter,
        month,
        yearMonth: `${year}-${mm}`,
        isQuarterEnd,
      });
    }
  }
  return rows;
}

export function buildTradeFlows(): TradeSeedRow[] {
  const templates: Array<{
    country: string;
    partner: string;
    ncm: string;
    productGroup: string;
    flowType: "EXPORT" | "IMPORT";
    baseFob: number;
    baseTons: number;
    growthPerYear: number;
  }> = [
    {
      country: "BRA",
      partner: "Asia",
      ncm: "1201.90",
      productGroup: "Soybeans",
      flowType: "EXPORT",
      baseFob: 3850,
      baseTons: 7400000,
      growthPerYear: 1.04,
    },
    {
      country: "BRA",
      partner: "Asia",
      ncm: "2601.11",
      productGroup: "Iron Ore",
      flowType: "EXPORT",
      baseFob: 2450,
      baseTons: 29500000,
      growthPerYear: 1.02,
    },
    {
      country: "BRA",
      partner: "North America",
      ncm: "2709.00",
      productGroup: "Crude Petroleum",
      flowType: "EXPORT",
      baseFob: 1920,
      baseTons: 3400000,
      growthPerYear: 1.07,
    },
    {
      country: "BRA",
      partner: "Europe",
      ncm: "8482.10",
      productGroup: "Ball & Roller Bearings",
      flowType: "IMPORT",
      baseFob: 145,
      baseTons: 9800,
      growthPerYear: 1.05,
    },
    {
      country: "BRA",
      partner: "Asia",
      ncm: "8708.99",
      productGroup: "Automotive Parts",
      flowType: "IMPORT",
      baseFob: 420,
      baseTons: 54000,
      growthPerYear: 1.06,
    },
    {
      country: "MEX",
      partner: "North America",
      ncm: "8708.99",
      productGroup: "Automotive Parts",
      flowType: "EXPORT",
      baseFob: 3150,
      baseTons: 410000,
      growthPerYear: 1.08,
    },
    {
      country: "MEX",
      partner: "Asia",
      ncm: "8482.10",
      productGroup: "Ball & Roller Bearings",
      flowType: "IMPORT",
      baseFob: 182,
      baseTons: 12100,
      growthPerYear: 1.07,
    },
  ];

  const rows: TradeSeedRow[] = [];
  for (let year = 2023; year <= 2025; year++) {
    const yearIdx = year - 2023;
    for (let month = 1; month <= 12; month++) {
      // Deterministic seasonal factor (no Math.random so seeds are 100% reproducible)
      const seasonal = 1 + 0.12 * Math.sin(((month - 3) / 12) * 2 * Math.PI);
      for (const tpl of templates) {
        const factor = Math.pow(tpl.growthPerYear, yearIdx) * seasonal;
        rows.push({
          country: tpl.country,
          partner: tpl.partner,
          ncm: tpl.ncm,
          productGroup: tpl.productGroup,
          flowType: tpl.flowType,
          year,
          month,
          fobUsdMillions: Number((tpl.baseFob * factor).toFixed(2)),
          netWeightTons: Number((tpl.baseTons * factor).toFixed(0)),
        });
      }
    }
  }
  return rows;
}
