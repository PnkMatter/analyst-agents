import { generateText } from "ai";
import { getLanguageModel } from "@/lib/llm/provider";
import { compareNumbers } from "@/lib/tools";
import type { ReviewVerdict, SqlQueryResult } from "@/lib/types";

export interface ReviewerAgentOutput {
  finalAnswer: string;
  initialVerdict: ReviewVerdict;
  finalVerdict: ReviewVerdict;
  inputTokens: number;
  outputTokens: number;
}

/**
 * Reviewer Agent:
 * 1. Deterministically extracts every numeric claim from the draft answer and checks it
 *    against the raw SQL query results via `compare_numbers`.
 * 2. If any discrepancy is detected, rejects the draft and runs a strict correction pass
 *    using ONLY grounded numbers from the SQL output.
 */
export async function runReviewerAgent(params: {
  question: string;
  draftAnswer: string;
  sqlResults: SqlQueryResult[];
  groundedFallbackAnswer: string;
}): Promise<ReviewerAgentOutput> {
  const { question, draftAnswer, sqlResults, groundedFallbackAnswer } = params;

  const initialVerdict = compareNumbers(draftAnswer, sqlResults);

  if (initialVerdict.approved) {
    return {
      finalAnswer: draftAnswer,
      initialVerdict,
      finalVerdict: initialVerdict,
      inputTokens: 0,
      outputTokens: 0,
    };
  }

  // Discrepancy detected — run correction pass
  const fastModel = getLanguageModel("fast");

  if (!fastModel) {
    const correctedAnswer = `${groundedFallbackAnswer}\n\n> **Reviewer Agent Note:** Caught and corrected ungrounded figure(s) (${initialVerdict.unmatchedClaims
      .map((u) => u.rawText)
      .join(", ")}) before delivery. All numbers above match the SQL query output.`;
    const finalVerdict: ReviewVerdict = {
      ...compareNumbers(groundedFallbackAnswer, sqlResults),
      corrected: true,
      notes: `Caught ${initialVerdict.unmatchedClaims.length} ungrounded number(s) (${initialVerdict.unmatchedClaims
        .map((u) => u.rawText)
        .join(", ")}) and rewrote answer strictly from SQL output.`,
    };

    return {
      finalAnswer: correctedAnswer,
      initialVerdict,
      finalVerdict,
      inputTokens: 0,
      outputTokens: 0,
    };
  }

  const sqlContext = sqlResults
    .map(
      (r, idx) =>
        `Query #${idx + 1} (${r.rowCount} rows):\nSQL: ${r.sql}\nRows: ${JSON.stringify(r.rows.slice(0, 40))}`,
    )
    .join("\n\n");

  const correction = await generateText({
    model: fastModel,
    system: `You are the Reviewer Agent. The previous draft contained numeric claims that DO NOT exist in the SQL query results.
Rewrite the answer so that EVERY single number matches the SQL results verbatim. Do not estimate, extrapolate, or invent any numbers. Keep the tone clear and concise.`,
    prompt: `User question: ${question}

Rejected draft:
${draftAnswer}

Flagged ungrounded numbers: ${initialVerdict.unmatchedClaims.map((u) => u.rawText).join(", ")}

Authoritative SQL Results:
${sqlContext}`,
  });

  const rewritten = correction.text.trim() || groundedFallbackAnswer;
  const recheck = compareNumbers(rewritten, sqlResults);

  // If LLM rewrite still contains ungrounded numbers, fall back to deterministic SQL summary
  const safeFinalAnswer = recheck.approved ? rewritten : groundedFallbackAnswer;
  const finalVerdict: ReviewVerdict = {
    ...(recheck.approved ? recheck : compareNumbers(groundedFallbackAnswer, sqlResults)),
    corrected: true,
    notes: `Caught ${initialVerdict.unmatchedClaims.length} ungrounded number(s) (${initialVerdict.unmatchedClaims
      .map((u) => u.rawText)
      .join(", ")}) and corrected answer against SQL results.`,
  };

  return {
    finalAnswer: safeFinalAnswer,
    initialVerdict,
    finalVerdict,
    inputTokens: correction.usage?.promptTokens ?? 0,
    outputTokens: correction.usage?.completionTokens ?? 0,
  };
}
