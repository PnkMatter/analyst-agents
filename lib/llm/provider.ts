import { createAnthropic } from "@ai-sdk/anthropic";
import { createOpenAI } from "@ai-sdk/openai";
import type { LanguageModelV1 } from "ai";

export type ActiveProvider = "anthropic" | "openai" | "demo";

export interface ProviderConfig {
  provider: ActiveProvider;
  primaryModelName: string;
  fastModelName: string;
}

export function resolveProviderConfig(): ProviderConfig {
  const requested = (process.env.LLM_PROVIDER ?? "anthropic").toLowerCase();

  if (requested === "demo") {
    return {
      provider: "demo",
      primaryModelName: "demo-deterministic-v1",
      fastModelName: "demo-deterministic-v1",
    };
  }

  if (requested === "openai" && process.env.OPENAI_API_KEY) {
    return {
      provider: "openai",
      primaryModelName: process.env.OPENAI_MODEL ?? "gpt-4o",
      fastModelName: process.env.OPENAI_FAST_MODEL ?? "gpt-4o-mini",
    };
  }

  if (requested === "anthropic" && process.env.ANTHROPIC_API_KEY) {
    return {
      provider: "anthropic",
      primaryModelName: process.env.ANTHROPIC_MODEL ?? "claude-sonnet-4-20250514",
      fastModelName: process.env.ANTHROPIC_FAST_MODEL ?? "claude-3-5-haiku-20241022",
    };
  }

  // Fallback if another key is present
  if (process.env.ANTHROPIC_API_KEY) {
    return {
      provider: "anthropic",
      primaryModelName: process.env.ANTHROPIC_MODEL ?? "claude-sonnet-4-20250514",
      fastModelName: process.env.ANTHROPIC_FAST_MODEL ?? "claude-3-5-haiku-20241022",
    };
  }

  if (process.env.OPENAI_API_KEY) {
    return {
      provider: "openai",
      primaryModelName: process.env.OPENAI_MODEL ?? "gpt-4o",
      fastModelName: process.env.OPENAI_FAST_MODEL ?? "gpt-4o-mini",
    };
  }

  return {
    provider: "demo",
    primaryModelName: "demo-deterministic-v1",
    fastModelName: "demo-deterministic-v1",
  };
}

export function getLanguageModel(tier: "primary" | "fast" = "primary"): LanguageModelV1 | null {
  const cfg = resolveProviderConfig();
  if (cfg.provider === "demo") return null;

  const modelId = tier === "primary" ? cfg.primaryModelName : cfg.fastModelName;

  if (cfg.provider === "anthropic") {
    const anthropic = createAnthropic({
      apiKey: process.env.ANTHROPIC_API_KEY,
    });
    return anthropic(modelId);
  }

  const openai = createOpenAI({
    apiKey: process.env.OPENAI_API_KEY,
  });
  return openai(modelId);
}

/**
 * Rough USD cost estimator per 1M tokens for observability telemetry.
 */
export function estimateCostUsd(
  provider: ActiveProvider,
  model: string,
  inputTokens: number,
  outputTokens: number,
): number {
  if (provider === "demo") return 0;

  let inRate = 3.0; // $/1M input
  let outRate = 15.0; // $/1M output

  const lower = model.toLowerCase();
  if (lower.includes("haiku")) {
    inRate = 0.8;
    outRate = 4.0;
  } else if (lower.includes("4o-mini")) {
    inRate = 0.15;
    outRate = 0.6;
  } else if (lower.includes("gpt-4o")) {
    inRate = 2.5;
    outRate = 10.0;
  }

  const cost = (inputTokens / 1_000_000) * inRate + (outputTokens / 1_000_000) * outRate;
  return Number(cost.toFixed(6));
}
