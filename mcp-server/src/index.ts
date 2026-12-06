#!/usr/bin/env node
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { getGoldDataAdapter } from "../../lib/db/adapter";

/**
 * Standalone Model Context Protocol (MCP) Server for Analyst Agents.
 *
 * Exposes read-only Gold Lakehouse analytics tools (`describe_schema`, `run_sql`)
 * over stdio so Claude Desktop, Cursor, or Antigravity can query the exact same
 * guarded schema as the web multi-agent application.
 */
async function main() {
  const adapter = getGoldDataAdapter();

  const server = new McpServer({
    name: "analyst-agents-gold-mcp",
    version: "1.0.0",
  });

  server.tool(
    "describe_schema",
    "Inspect the LATAM Open Lakehouse Gold star schema (tables, columns, row counts, and sample values).",
    {},
    async () => {
      const schema = await adapter.describeSchema();
      return {
        content: [
          {
            type: "text",
            text: JSON.stringify(
              {
                source: adapter.source,
                dialect: adapter.dialect,
                tables: schema,
              },
              null,
              2,
            ),
          },
        ],
      };
    },
  );

  const runSqlShape = {
    sql: z
      .string()
      .min(6)
      .describe("Read-only SELECT or WITH SQL query against Gold tables."),
    maxRows: z
      .number()
      .int()
      .min(1)
      .max(500)
      .optional()
      .describe("Maximum number of rows to return (default 200)."),
  };

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  (server.tool as any)(
    "run_sql",
    "Execute a read-only SELECT or WITH SQL query against the Gold schema. Enforces table allowlist, blocks DDL/DML, and caps rows.",
    runSqlShape,
    async ({ sql, maxRows }: { sql: string; maxRows?: number }) => {
      try {
        const result = await adapter.runQuery(sql, maxRows);
        return {
          content: [
            {
              type: "text",
              text: JSON.stringify(result, null, 2),
            },
          ],
        };
      } catch (err) {
        return {
          isError: true,
          content: [
            {
              type: "text",
              text: err instanceof Error ? err.message : "SQL execution failed.",
            },
          ],
        };
      }
    },
  );

  const transport = new StdioServerTransport();
  await server.connect(transport);
}

main().catch((err) => {
  console.error("Fatal MCP server error:", err);
  process.exit(1);
});
