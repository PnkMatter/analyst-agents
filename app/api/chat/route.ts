import crypto from "node:crypto";
import { NextRequest } from "next/server";
import { z } from "zod";
import { runAnalystOrchestrator } from "@/lib/agents/orchestrator";
import { getGoldDataAdapter } from "@/lib/db/adapter";
import { getMemoryStore } from "@/lib/db/memory";
import { checkRateLimit } from "@/lib/rate-limit";
import type { StoredMessage, StreamEvent } from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const ChatRequestSchema = z.object({
  conversationId: z.string().min(1).max(128).optional(),
  question: z.string().trim().min(2).max(2000),
  simulateHallucination: z.boolean().optional(),
});

export async function POST(req: NextRequest) {
  const clientIp =
    req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "local";
  const rate = checkRateLimit(clientIp);
  if (!rate.allowed) {
    return Response.json(
      {
        error: "Rate limit exceeded. Please wait before sending another query.",
        retryAfterMs: rate.retryAfterMs,
      },
      {
        status: 429,
        headers: {
          "Retry-After": String(Math.ceil(rate.retryAfterMs / 1000)),
        },
      },
    );
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: "Invalid JSON payload." }, { status: 400 });
  }

  const parsed = ChatRequestSchema.safeParse(body);
  if (!parsed.success) {
    return Response.json(
      { error: "Validation failed", details: parsed.error.flatten() },
      { status: 400 },
    );
  }

  const conversationId = parsed.data.conversationId ?? crypto.randomUUID();
  const question = parsed.data.question;
  const simulateHallucination = parsed.data.simulateHallucination ?? false;

  const memory = getMemoryStore();
  const adapter = getGoldDataAdapter();

  const history = await memory.getMessages(conversationId);
  const userMessage: StoredMessage = {
    id: crypto.randomUUID(),
    conversationId,
    role: "user",
    content: question,
    createdAt: new Date().toISOString(),
  };
  await memory.appendMessage(userMessage);

  const encoder = new TextEncoder();

  const stream = new ReadableStream({
    async start(controller) {
      const send = (event: StreamEvent) => {
        controller.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`));
      };

      try {
        const { assistantMessage } = await runAnalystOrchestrator({
          conversationId,
          question,
          history,
          adapter,
          simulateHallucination,
          onEvent: send,
        });

        await memory.appendMessage(assistantMessage);
      } catch (err) {
        const message =
          err instanceof Error ? err.message : "Unexpected agent pipeline error.";
        send({ type: "error", message });
      } finally {
        controller.close();
      }
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-RateLimit-Remaining": String(rate.remaining),
    },
  });
}
