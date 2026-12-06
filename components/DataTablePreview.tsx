"use client";

import { useState } from "react";
import { Download, Table2 } from "lucide-react";
import type { SqlQueryResult } from "@/lib/types";

interface DataTablePreviewProps {
  sqlResults: SqlQueryResult[];
  markdownReport: string;
}

export function DataTablePreview({
  sqlResults,
  markdownReport,
}: DataTablePreviewProps) {
  const [expanded, setExpanded] = useState(false);
  const primary = sqlResults[0];
  if (!primary || primary.rows.length === 0) return null;

  const visibleRows = expanded ? primary.rows.slice(0, 50) : primary.rows.slice(0, 6);

  const handleDownloadMarkdown = () => {
    const blob = new Blob([markdownReport], { type: "text/markdown;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `analyst-report-${new Date().toISOString().slice(0, 10)}.md`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="rounded-xl border border-slate-800 bg-slate-900/50">
      <div className="flex items-center justify-between border-b border-slate-800 px-3.5 py-2 text-xs">
        <div className="flex items-center gap-2 text-slate-300">
          <Table2 className="h-3.5 w-3.5 text-sky-400" />
          <span className="font-medium">SQL Ground Truth</span>
          <span className="text-slate-500">
            ({primary.rowCount} rows · {primary.executionMs}ms · {primary.source})
          </span>
        </div>

        <div className="flex items-center gap-2">
          {primary.rows.length > 6 && (
            <button
              type="button"
              onClick={() => setExpanded((v) => !v)}
              className="rounded-md border border-slate-700 px-2 py-0.5 text-[11px] text-slate-300 hover:bg-slate-800"
            >
              {expanded ? "Show fewer" : `Show ${Math.min(primary.rows.length, 50)} rows`}
            </button>
          )}
          <button
            type="button"
            onClick={handleDownloadMarkdown}
            className="inline-flex items-center gap-1 rounded-md border border-slate-700 px-2 py-0.5 text-[11px] text-slate-300 hover:bg-slate-800"
            title="Export verified analysis and SQL as Markdown"
          >
            <Download className="h-3 w-3" />
            Export MD
          </button>
        </div>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full text-left text-xs">
          <thead>
            <tr className="border-b border-slate-800/80 bg-slate-950/60 text-slate-400">
              {primary.columns.map((col) => (
                <th key={col} className="whitespace-nowrap px-3 py-2 font-medium">
                  {col}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-800/60">
            {visibleRows.map((row, idx) => (
              <tr key={idx} className="hover:bg-slate-800/30">
                {primary.columns.map((col) => (
                  <td
                    key={col}
                    className="whitespace-nowrap px-3 py-1.5 font-mono text-[11px] text-slate-200"
                  >
                    {row[col] === null || row[col] === undefined
                      ? "—"
                      : String(row[col])}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
