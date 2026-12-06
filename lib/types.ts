export type AgentRole = "orchestrator" | "sql" | "chart" | "reviewer";

export interface ColumnSchema {
  name: string;
  type: string;
  description: string;
  nullable?: boolean;
  primaryKey?: boolean;
}

export interface TableSchema {
  name: string;
  description: string;
  rowCount: number;
  columns: ColumnSchema[];
  sampleValues?: Record<string, string[]>;
}

export interface SqlQueryResult {
  sql: string;
  columns: string[];
  rows: Record<string, unknown>[];
  rowCount: number;
  truncated: boolean;
  executionMs: number;
  source: "sqlite" | "postgres" | "databricks";
}

export interface ChartArtifact {
  title: string;
  description: string;
  chartType: "line" | "bar" | "area" | "scatter";
  vegaLiteSpec: Record<string, unknown>;
}

export interface NumberClaimCheck {
  rawText: string;
  value: number;
  matched: boolean;
  matchedSqlValue?: number;
  toleranceUsed?: number;
}

export interface ReviewVerdict {
  approved: boolean;
  totalNumbersChecked: number;
  matchedCount: number;
  unmatchedClaims: NumberClaimCheck[];
  allClaims: NumberClaimCheck[];
  notes: string;
  corrected: boolean;
}

export interface AgentTraceStep {
  id: string;
  agent: AgentRole;
  title: string;
  status: "running" | "completed" | "warning" | "error";
  startedAt: string;
  durationMs?: number;
  summary?: string;
  sql?: string;
  rowCount?: number;
  toolName?: string;
  reviewVerdict?: ReviewVerdict;
}

export interface UsageMetrics {
  provider: "anthropic" | "openai" | "demo";
  model: string;
  inputTokens: number;
  outputTokens: number;
  estimatedCostUsd: number;
  totalDurationMs: number;
}

export interface StoredMessage {
  id: string;
  conversationId: string;
  role: "user" | "assistant";
  content: string;
  createdAt: string;
  trace?: AgentTraceStep[];
  sqlResults?: SqlQueryResult[];
  chart?: ChartArtifact | null;
  review?: ReviewVerdict | null;
  usage?: UsageMetrics | null;
}

export interface ConversationSummary {
  id: string;
  title: string;
  updatedAt: string;
  messageCount: number;
}

export type StreamEvent =
  | { type: "meta"; conversationId: string; provider: string; dataSource: string }
  | { type: "trace"; step: AgentTraceStep }
  | { type: "sql_result"; result: SqlQueryResult }
  | { type: "chart"; chart: ChartArtifact }
  | { type: "review"; verdict: ReviewVerdict }
  | { type: "token"; text: string }
  | { type: "done"; message: StoredMessage }
  | { type: "error"; message: string };
