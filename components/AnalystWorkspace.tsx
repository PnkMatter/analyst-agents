"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  Bot,
  Database,
  MessageSquarePlus,
  Send,
  ShieldCheck,
  Sparkles,
  Trash2,
  User,
} from "lucide-react";
import type {
  AgentTraceStep,
  ChartArtifact,
  ConversationSummary,
  ReviewVerdict,
  SqlQueryResult,
  StoredMessage,
  StreamEvent,
} from "@/lib/types";
import { AgentTracePanel } from "./AgentTracePanel";
import { DataTablePreview } from "./DataTablePreview";
import { VegaChart } from "./VegaChart";

interface HealthInfo {
  provider: string;
  primaryModel: string;
  dataSource: string;
  dialect: string;
}

const SAMPLE_PROMPTS = [
  {
    label: "LATAM Policy Rates (2025)",
    question:
      "Compare 2025 monthly central bank policy rates across Brazil, Mexico, Chile, and the US.",
    simulateHallucination: false,
  },
  {
    label: "Brazil IPCA vs US CPI",
    question: "How did Brazil IPCA inflation compare to US CPI in 2025?",
    simulateHallucination: false,
  },
  {
    label: "Trade Flows by Product",
    question:
      "Show total 2024–2025 trade flows in FOB USD millions by country and product group.",
    simulateHallucination: false,
  },
  {
    label: "Demo: Reviewer Catches Wrong Number",
    question:
      "Analyze Brazil USD/BRL exchange rate in 2024–2025 and verify all figures.",
    simulateHallucination: true,
  },
];

function renderSimpleMarkdown(content: string) {
  const lines = content.split("\n");
  return (
    <div className="space-y-1.5 text-sm leading-relaxed text-slate-200">
      {lines.map((line, i) => {
        if (!line.trim()) return <div key={i} className="h-1" />;
        if (line.startsWith("### ")) {
          return (
            <h3 key={i} className="pt-1 text-sm font-semibold text-white">
              {line.slice(4)}
            </h3>
          );
        }
        if (line.startsWith("> ")) {
          return (
            <blockquote
              key={i}
              className="rounded-r-lg border-l-2 border-amber-400 bg-amber-950/30 px-3 py-2 text-xs text-amber-200"
            >
              {formatInline(line.slice(2))}
            </blockquote>
          );
        }
        if (line.startsWith("- ")) {
          return (
            <div key={i} className="flex gap-2 pl-1">
              <span className="text-sky-400">•</span>
              <span>{formatInline(line.slice(2))}</span>
            </div>
          );
        }
        return <p key={i}>{formatInline(line)}</p>;
      })}
    </div>
  );
}

function formatInline(text: string) {
  const parts = text.split(/(\*\*[^*]+\*\*|`[^`]+`)/g);
  return parts.map((part, idx) => {
    if (part.startsWith("**") && part.endsWith("**")) {
      return (
        <strong key={idx} className="font-semibold text-white">
          {part.slice(2, -2)}
        </strong>
      );
    }
    if (part.startsWith("`") && part.endsWith("`")) {
      return (
        <code
          key={idx}
          className="rounded bg-slate-800 px-1.5 py-0.5 font-mono text-xs text-sky-300"
        >
          {part.slice(1, -1)}
        </code>
      );
    }
    return <span key={idx}>{part}</span>;
  });
}

function buildMarkdownExport(message: StoredMessage): string {
  const sqlBlock = message.sqlResults?.[0]?.sql
    ? `\n\n## Executed SQL\n\`\`\`sql\n${message.sqlResults[0].sql}\n\`\`\``
    : "";
  const reviewBlock = message.review
    ? `\n\n## Reviewer Verification\n- Status: ${message.review.approved ? "Approved" : "Flagged"}\n- Numbers verified: ${message.review.matchedCount}/${message.review.totalNumbersChecked}\n- Notes: ${message.review.notes}`
    : "";
  return `# Analyst Agents Report\n\n${message.content}${sqlBlock}${reviewBlock}\n`;
}

export function AnalystWorkspace() {
  const [conversations, setConversations] = useState<ConversationSummary[]>([]);
  const [activeConversationId, setActiveConversationId] = useState<string | null>(
    null,
  );
  const [messages, setMessages] = useState<StoredMessage[]>([]);
  const [input, setInput] = useState("");
  const [isStreaming, setIsStreaming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [health, setHealth] = useState<HealthInfo | null>(null);

  // Live streaming state for the in-flight assistant turn
  const [liveTrace, setLiveTrace] = useState<AgentTraceStep[]>([]);
  const [liveSqlResults, setLiveSqlResults] = useState<SqlQueryResult[]>([]);
  const [liveChart, setLiveChart] = useState<ChartArtifact | null>(null);
  const [liveReview, setLiveReview] = useState<ReviewVerdict | null>(null);
  const [liveText, setLiveText] = useState("");

  const bottomRef = useRef<HTMLDivElement | null>(null);

  const loadConversations = useCallback(async () => {
    try {
      const res = await fetch("/api/conversations");
      if (!res.ok) return;
      const data = (await res.json()) as { conversations: ConversationSummary[] };
      setConversations(data.conversations);
    } catch {
      // ignore transient errors
    }
  }, []);

  useEffect(() => {
    void loadConversations();
    fetch("/api/health")
      .then((r) => (r.ok ? r.json() : null))
      .then((data: HealthInfo | null) => {
        if (data) setHealth(data);
      })
      .catch(() => undefined);
  }, [loadConversations]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, liveText, liveTrace]);

  const selectConversation = async (id: string) => {
    setActiveConversationId(id);
    setError(null);
    const res = await fetch(`/api/conversations/${id}`);
    if (res.ok) {
      const data = (await res.json()) as { messages: StoredMessage[] };
      setMessages(data.messages);
    }
  };

  const handleDeleteConversation = async (id: string) => {
    await fetch(`/api/conversations?id=${encodeURIComponent(id)}`, {
      method: "DELETE",
    });
    if (activeConversationId === id) {
      setActiveConversationId(null);
      setMessages([]);
    }
    await loadConversations();
  };

  const startNewConversation = () => {
    setActiveConversationId(null);
    setMessages([]);
    setError(null);
  };

  const sendQuestion = async (
    questionText: string,
    simulateHallucination = false,
  ) => {
    const trimmed = questionText.trim();
    if (!trimmed || isStreaming) return;

    setError(null);
    setInput("");
    setIsStreaming(true);
    setLiveTrace([]);
    setLiveSqlResults([]);
    setLiveChart(null);
    setLiveReview(null);
    setLiveText("");

    const optimisticUserMsg: StoredMessage = {
      id: `temp-${Date.now()}`,
      conversationId: activeConversationId ?? "pending",
      role: "user",
      content: trimmed,
      createdAt: new Date().toISOString(),
    };
    setMessages((prev) => [...prev, optimisticUserMsg]);

    try {
      const res = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          conversationId: activeConversationId ?? undefined,
          question: trimmed,
          simulateHallucination,
        }),
      });

      if (!res.ok) {
        const errBody = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(errBody.error ?? `Request failed (${res.status})`);
      }

      const reader = res.body?.getReader();
      if (!reader) throw new Error("Response stream unavailable.");

      const decoder = new TextDecoder();
      let buffer = "";

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });

        const chunks = buffer.split("\n\n");
        buffer = chunks.pop() ?? "";

        for (const chunk of chunks) {
          const line = chunk
            .split("\n")
            .find((l) => l.startsWith("data: "));
          if (!line) continue;

          const event = JSON.parse(line.slice(6)) as StreamEvent;

          if (event.type === "meta") {
            setActiveConversationId(event.conversationId);
          } else if (event.type === "trace") {
            setLiveTrace((prev) => {
              const idx = prev.findIndex((s) => s.id === event.step.id);
              if (idx >= 0) {
                const copy = [...prev];
                copy[idx] = event.step;
                return copy;
              }
              return [...prev, event.step];
            });
          } else if (event.type === "sql_result") {
            setLiveSqlResults((prev) => [...prev, event.result]);
          } else if (event.type === "chart") {
            setLiveChart(event.chart);
          } else if (event.type === "review") {
            setLiveReview(event.verdict);
          } else if (event.type === "token") {
            setLiveText((prev) => prev + event.text);
          } else if (event.type === "done") {
            setMessages((prev) => [...prev, event.message]);
            setLiveTrace([]);
            setLiveSqlResults([]);
            setLiveChart(null);
            setLiveReview(null);
            setLiveText("");
            void loadConversations();
          } else if (event.type === "error") {
            setError(event.message);
          }
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to run analyst agents.");
    } finally {
      setIsStreaming(false);
    }
  };

  return (
    <div className="flex h-screen overflow-hidden bg-slate-950 text-slate-100">
      {/* Sidebar */}
      <aside className="hidden w-72 flex-col border-r border-slate-800/80 bg-slate-950/95 md:flex">
        <div className="border-b border-slate-800/80 p-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-sky-500/15 text-sky-400 ring-1 ring-sky-500/30">
              <Sparkles className="h-5 w-5" />
            </div>
            <div>
              <h1 className="text-sm font-semibold tracking-tight text-white">
                Analyst Agents
              </h1>
              <p className="text-[11px] text-slate-400">
                Multi-Agent Lakehouse Analytics
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={startNewConversation}
            className="mt-4 flex w-full items-center justify-center gap-2 rounded-lg border border-slate-700/80 bg-slate-900 px-3 py-2 text-xs font-medium text-slate-200 transition hover:border-sky-500/50 hover:bg-slate-800"
          >
            <MessageSquarePlus className="h-3.5 w-3.5" />
            New Analysis
          </button>
        </div>

        {/* Conversation history */}
        <div className="flex-1 overflow-y-auto p-3">
          <p className="mb-2 px-2 text-[10px] font-semibold uppercase tracking-wider text-slate-500">
            Conversations
          </p>
          {conversations.length === 0 ? (
            <p className="px-2 text-xs text-slate-500">
              No saved threads yet. Ask a question to start.
            </p>
          ) : (
            <div className="space-y-1">
              {conversations.map((conv) => (
                <div
                  key={conv.id}
                  className={`group flex items-center justify-between rounded-lg px-2.5 py-2 text-xs transition ${
                    activeConversationId === conv.id
                      ? "bg-slate-800/90 text-white"
                      : "text-slate-400 hover:bg-slate-900 hover:text-slate-200"
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => void selectConversation(conv.id)}
                    className="flex-1 truncate text-left"
                  >
                    {conv.title}
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleDeleteConversation(conv.id)}
                    className="ml-2 hidden text-slate-500 hover:text-rose-400 group-hover:inline-flex"
                    title="Delete conversation"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Environment status */}
        <div className="border-t border-slate-800/80 p-3 text-[11px] text-slate-400">
          <div className="flex items-center justify-between">
            <span className="inline-flex items-center gap-1.5">
              <Database className="h-3.5 w-3.5 text-sky-400" />
              Gold Source
            </span>
            <span className="font-mono text-slate-200">
              {health?.dataSource ?? "sqlite"}
            </span>
          </div>
          <div className="mt-1.5 flex items-center justify-between">
            <span className="inline-flex items-center gap-1.5">
              <Bot className="h-3.5 w-3.5 text-indigo-400" />
              LLM Mode
            </span>
            <span className="font-mono text-slate-200">
              {health?.provider ?? "auto"}
            </span>
          </div>
          <div className="mt-1.5 flex items-center justify-between">
            <span className="inline-flex items-center gap-1.5">
              <ShieldCheck className="h-3.5 w-3.5 text-emerald-400" />
              SQL Guardrail
            </span>
            <span className="text-emerald-400">Read-Only</span>
          </div>
        </div>
      </aside>

      {/* Main chat pane */}
      <main className="flex flex-1 flex-col overflow-hidden">
        <header className="flex items-center justify-between border-b border-slate-800/80 bg-slate-950/80 px-5 py-3 backdrop-blur">
          <div>
            <h2 className="text-sm font-semibold text-white">
              LATAM Open Lakehouse · Gold Analytics
            </h2>
            <p className="text-xs text-slate-400">
              Every number is queried from SQL and verified by the Reviewer Agent before
              delivery.
            </p>
          </div>
          <div className="hidden items-center gap-2 text-[11px] text-slate-400 sm:flex">
            <span className="rounded-full border border-slate-800 bg-slate-900 px-2.5 py-1">
              Orchestrator → SQL → Chart → Reviewer
            </span>
          </div>
        </header>

        <div className="flex-1 overflow-y-auto px-4 py-6 sm:px-8">
          <div className="mx-auto max-w-4xl space-y-6">
            {messages.length === 0 && !isStreaming && (
              <div className="rounded-2xl border border-slate-800/80 bg-slate-900/40 p-6">
                <h3 className="text-base font-semibold text-white">
                  Ask a business question over the Gold schema
                </h3>
                <p className="mt-1 text-xs text-slate-400">
                  Tables available: <code>dim_country</code>, <code>dim_indicator</code>,{" "}
                  <code>dim_date</code>, <code>fct_indicator_observation</code>,{" "}
                  <code>fct_trade_flow</code>.
                </p>

                <div className="mt-4 grid gap-2.5 sm:grid-cols-2">
                  {SAMPLE_PROMPTS.map((sample) => (
                    <button
                      key={sample.label}
                      type="button"
                      onClick={() =>
                        void sendQuestion(sample.question, sample.simulateHallucination)
                      }
                      className={`rounded-xl border p-3.5 text-left transition ${
                        sample.simulateHallucination
                          ? "border-amber-500/30 bg-amber-950/20 hover:border-amber-400/50"
                          : "border-slate-800 bg-slate-950/60 hover:border-sky-500/40 hover:bg-slate-900"
                      }`}
                    >
                      <div className="flex items-center justify-between text-xs font-semibold text-slate-100">
                        <span>{sample.label}</span>
                        {sample.simulateHallucination && (
                          <AlertTriangle className="h-3.5 w-3.5 text-amber-400" />
                        )}
                      </div>
                      <p className="mt-1 text-xs text-slate-400">{sample.question}</p>
                    </button>
                  ))}
                </div>
              </div>
            )}

            {messages.map((msg) => (
              <div key={msg.id} className="space-y-3">
                {msg.role === "user" ? (
                  <div className="flex items-start justify-end gap-3">
                    <div className="max-w-2xl rounded-2xl bg-sky-600/20 px-4 py-2.5 text-sm text-slate-100 ring-1 ring-sky-500/30">
                      {msg.content}
                    </div>
                    <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-slate-800 text-slate-300">
                      <User className="h-4 w-4" />
                    </div>
                  </div>
                ) : (
                  <div className="flex items-start gap-3">
                    <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-indigo-500/15 text-indigo-300 ring-1 ring-indigo-500/30">
                      <Bot className="h-4 w-4" />
                    </div>
                    <div className="min-w-0 flex-1 space-y-3">
                      {msg.trace && msg.trace.length > 0 && (
                        <AgentTracePanel steps={msg.trace} defaultOpen={false} />
                      )}

                      <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4">
                        {renderSimpleMarkdown(msg.content)}

                        {msg.review && (
                          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-slate-800/80 pt-2.5 text-[11px] text-slate-400">
                            <span
                              className={`inline-flex items-center gap-1.5 font-medium ${
                                msg.review.corrected
                                  ? "text-amber-300"
                                  : "text-emerald-300"
                              }`}
                            >
                              <ShieldCheck className="h-3.5 w-3.5" />
                              {msg.review.notes}
                            </span>
                            {msg.usage && (
                              <span className="font-mono text-[10px] text-slate-500">
                                {msg.usage.model} · {msg.usage.totalDurationMs}ms
                                {msg.usage.estimatedCostUsd > 0
                                  ? ` · $${msg.usage.estimatedCostUsd.toFixed(4)}`
                                  : ""}
                              </span>
                            )}
                          </div>
                        )}
                      </div>

                      {msg.chart && <VegaChart chart={msg.chart} />}

                      {msg.sqlResults && msg.sqlResults.length > 0 && (
                        <DataTablePreview
                          sqlResults={msg.sqlResults}
                          markdownReport={buildMarkdownExport(msg)}
                        />
                      )}
                    </div>
                  </div>
                )}
              </div>
            ))}

            {/* In-flight streaming assistant turn */}
            {isStreaming && (
              <div className="flex items-start gap-3">
                <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-indigo-500/15 text-indigo-300 ring-1 ring-indigo-500/30">
                  <Bot className="h-4 w-4 animate-pulse" />
                </div>
                <div className="min-w-0 flex-1 space-y-3">
                  <AgentTracePanel steps={liveTrace} defaultOpen={true} />

                  {liveText && (
                    <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4">
                      {renderSimpleMarkdown(liveText)}
                    </div>
                  )}

                  {liveChart && <VegaChart chart={liveChart} />}

                  {liveReview && !liveText && (
                    <div className="text-xs text-emerald-300">{liveReview.notes}</div>
                  )}

                  {liveSqlResults.length > 0 && (
                    <DataTablePreview
                      sqlResults={liveSqlResults}
                      markdownReport={liveText}
                    />
                  )}
                </div>
              </div>
            )}

            {error && (
              <div className="rounded-xl border border-rose-500/30 bg-rose-950/30 p-3.5 text-xs text-rose-200">
                {error}
              </div>
            )}

            <div ref={bottomRef} />
          </div>
        </div>

        {/* Input bar */}
        <div className="border-t border-slate-800/80 bg-slate-950/90 px-4 py-3 sm:px-8">
          <div className="mx-auto max-w-4xl">
            {messages.length > 0 && !isStreaming && (
              <div className="mb-2 flex flex-wrap gap-1.5">
                {["And in Mexico?", "Show trade flows for bearings", "Compare GDP growth"].map(
                  (followup) => (
                    <button
                      key={followup}
                      type="button"
                      onClick={() => void sendQuestion(followup)}
                      className="rounded-full border border-slate-800 bg-slate-900 px-2.5 py-1 text-[11px] text-slate-400 transition hover:border-sky-500/40 hover:text-slate-200"
                    >
                      {followup}
                    </button>
                  ),
                )}
              </div>
            )}

            <form
              onSubmit={(e) => {
                e.preventDefault();
                void sendQuestion(input);
              }}
              className="flex items-center gap-2"
            >
              <input
                type="text"
                value={input}
                onChange={(e) => setInput(e.target.value)}
                placeholder="Ask a question about LATAM macro indicators or trade flows..."
                disabled={isStreaming}
                className="flex-1 rounded-xl border border-slate-800 bg-slate-900 px-4 py-3 text-sm text-slate-100 placeholder-slate-500 outline-none transition focus:border-sky-500/60 disabled:opacity-60"
              />
              <button
                type="submit"
                disabled={isStreaming || !input.trim()}
                className="inline-flex h-11 items-center gap-2 rounded-xl bg-sky-600 px-4 text-sm font-medium text-white transition hover:bg-sky-500 disabled:cursor-not-allowed disabled:opacity-50"
              >
                <Send className="h-4 w-4" />
                <span className="hidden sm:inline">Ask</span>
              </button>
            </form>
          </div>
        </div>
      </main>
    </div>
  );
}
