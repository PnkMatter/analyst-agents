"use client";

import { useState } from "react";
import {
  AlertTriangle,
  BarChart3,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Copy,
  Database,
  GitBranch,
  Loader2,
  ShieldCheck,
} from "lucide-react";
import type { AgentRole, AgentTraceStep } from "@/lib/types";

interface AgentTracePanelProps {
  steps: AgentTraceStep[];
  defaultOpen?: boolean;
}

const AGENT_META: Record<
  AgentRole,
  { label: string; color: string; icon: typeof GitBranch }
> = {
  orchestrator: {
    label: "Orchestrator",
    color: "bg-indigo-500/15 text-indigo-300 border-indigo-500/30",
    icon: GitBranch,
  },
  sql: {
    label: "SQL Agent",
    color: "bg-sky-500/15 text-sky-300 border-sky-500/30",
    icon: Database,
  },
  chart: {
    label: "Chart Agent",
    color: "bg-violet-500/15 text-violet-300 border-violet-500/30",
    icon: BarChart3,
  },
  reviewer: {
    label: "Reviewer Agent",
    color: "bg-emerald-500/15 text-emerald-300 border-emerald-500/30",
    icon: ShieldCheck,
  },
};

export function AgentTracePanel({ steps, defaultOpen = true }: AgentTracePanelProps) {
  const [open, setOpen] = useState(defaultOpen);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  if (steps.length === 0) return null;

  const isRunning = steps.some((s) => s.status === "running");
  const hasCorrection = steps.some((s) => s.reviewVerdict?.corrected);

  const handleCopySql = async (stepId: string, sql: string) => {
    await navigator.clipboard.writeText(sql);
    setCopiedId(stepId);
    setTimeout(() => setCopiedId(null), 1500);
  };

  return (
    <div
      className="rounded-xl border border-slate-800 bg-slate-900/60"
      data-testid="agent-trace-panel"
    >
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex w-full items-center justify-between px-3.5 py-2.5 text-left text-xs font-medium text-slate-300 hover:text-slate-100"
      >
        <div className="flex items-center gap-2">
          {open ? (
            <ChevronDown className="h-3.5 w-3.5 text-slate-400" />
          ) : (
            <ChevronRight className="h-3.5 w-3.5 text-slate-400" />
          )}
          <span className="uppercase tracking-wider text-slate-400">
            Agent Execution Trace
          </span>
          <span className="text-slate-500">·</span>
          <span className="text-slate-300">
            Orchestrator → SQL → Chart → Reviewer
          </span>
        </div>

        <div className="flex items-center gap-2">
          {isRunning ? (
            <span className="inline-flex items-center gap-1 rounded-full bg-sky-500/15 px-2 py-0.5 text-[11px] text-sky-300">
              <Loader2 className="h-3 w-3 animate-spin" />
              Running
            </span>
          ) : hasCorrection ? (
            <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-2 py-0.5 text-[11px] text-amber-300">
              <AlertTriangle className="h-3 w-3" />
              Discrepancy Corrected
            </span>
          ) : (
            <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[11px] text-emerald-300">
              <CheckCircle2 className="h-3 w-3" />
              Verified
            </span>
          )}
        </div>
      </button>

      {open && (
        <div className="space-y-2 border-t border-slate-800/80 px-3.5 py-3">
          {steps.map((step) => {
            const meta = AGENT_META[step.agent];
            const Icon = meta.icon;
            return (
              <div
                key={step.id}
                className="rounded-lg border border-slate-800/70 bg-slate-950/60 p-2.5 text-xs"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span
                      className={`inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-[11px] font-medium ${meta.color}`}
                    >
                      <Icon className="h-3 w-3" />
                      {meta.label}
                    </span>
                    <span className="font-medium text-slate-200">{step.title}</span>
                  </div>

                  <div className="flex items-center gap-2 text-[11px] text-slate-400">
                    {step.toolName && (
                      <code className="rounded bg-slate-800/80 px-1.5 py-0.5 text-[10px] text-slate-300">
                        {step.toolName}
                      </code>
                    )}
                    {typeof step.durationMs === "number" && (
                      <span>{step.durationMs}ms</span>
                    )}
                    {step.status === "running" && (
                      <Loader2 className="h-3.5 w-3.5 animate-spin text-sky-400" />
                    )}
                    {step.status === "completed" && (
                      <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />
                    )}
                    {step.status === "warning" && (
                      <AlertTriangle className="h-3.5 w-3.5 text-amber-400" />
                    )}
                  </div>
                </div>

                {step.summary && (
                  <p className="mt-1.5 text-slate-400">{step.summary}</p>
                )}

                {step.sql && (
                  <div className="mt-2 rounded-md border border-slate-800 bg-slate-950 p-2">
                    <div className="mb-1 flex items-center justify-between text-[10px] text-slate-400">
                      <span>
                        Executed Read-Only SQL
                        {typeof step.rowCount === "number"
                          ? ` (${step.rowCount} rows)`
                          : ""}
                      </span>
                      <button
                        type="button"
                        onClick={() => void handleCopySql(step.id, step.sql!)}
                        className="inline-flex items-center gap-1 text-slate-400 hover:text-slate-200"
                      >
                        <Copy className="h-3 w-3" />
                        {copiedId === step.id ? "Copied" : "Copy SQL"}
                      </button>
                    </div>
                    <pre className="overflow-x-auto text-[11px] leading-relaxed text-sky-200">
                      {step.sql}
                    </pre>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
