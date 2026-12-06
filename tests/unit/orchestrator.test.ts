import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { runAnalystOrchestrator } from "@/lib/agents/orchestrator";
import { SqliteGoldAdapter } from "@/lib/db/adapter";
import type { StreamEvent } from "@/lib/types";

describe("Multi-Agent Orchestrator Pipeline", () => {
  let tmpDir: string;
  let adapter: SqliteGoldAdapter;
  const originalProvider = process.env.LLM_PROVIDER;

  beforeAll(() => {
    process.env.LLM_PROVIDER = "demo";
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "analyst-agents-test-"));
    adapter = new SqliteGoldAdapter(path.join(tmpDir, "gold.sqlite"));
  });

  afterAll(() => {
    process.env.LLM_PROVIDER = originalProvider;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it("executes Orchestrator -> SQL -> Chart -> Reviewer end-to-end", async () => {
    const events: StreamEvent[] = [];

    const { assistantMessage } = await runAnalystOrchestrator({
      conversationId: "test-conv-1",
      question: "Compare 2025 policy rates across Brazil, Mexico, and the US.",
      history: [],
      adapter,
      onEvent: (ev) => events.push(ev),
    });

    expect(assistantMessage.sqlResults?.length).toBeGreaterThan(0);
    expect(assistantMessage.sqlResults?.[0].rowCount).toBeGreaterThan(0);
    expect(assistantMessage.chart).not.toBeNull();
    expect(assistantMessage.review?.approved).toBe(true);
    expect(assistantMessage.review?.corrected).toBe(false);

    const types = new Set(events.map((e) => e.type));
    expect(types.has("meta")).toBe(true);
    expect(types.has("trace")).toBe(true);
    expect(types.has("sql_result")).toBe(true);
    expect(types.has("chart")).toBe(true);
    expect(types.has("review")).toBe(true);
    expect(types.has("token")).toBe(true);
    expect(types.has("done")).toBe(true);
  });

  it("catches and corrects a hallucinated number via Reviewer Agent", async () => {
    const { assistantMessage } = await runAnalystOrchestrator({
      conversationId: "test-conv-2",
      question: "Analyze Brazil USD/BRL exchange rate in 2024-2025.",
      history: [],
      adapter,
      simulateHallucination: true,
    });

    expect(assistantMessage.review?.corrected).toBe(true);
    expect(assistantMessage.review?.approved).toBe(true);
    expect(assistantMessage.review?.notes).toContain("42.87%");
    expect(assistantMessage.content).not.toContain("projected regional benchmark");
  });
});
