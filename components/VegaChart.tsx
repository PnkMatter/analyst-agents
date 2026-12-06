"use client";

import { useEffect, useRef, useState } from "react";
import { BarChart3 } from "lucide-react";
import type { ChartArtifact } from "@/lib/types";

interface VegaChartProps {
  chart: ChartArtifact;
}

export function VegaChart({ chart }: VegaChartProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [renderError, setRenderError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    let finalize: (() => void) | undefined;

    async function render() {
      if (!containerRef.current) return;
      try {
        setRenderError(null);
        const vegaEmbed = (await import("vega-embed")).default;
        if (cancelled || !containerRef.current) return;
        const result = await vegaEmbed(
          containerRef.current,
          chart.vegaLiteSpec as Parameters<typeof vegaEmbed>[1],
          {
            actions: { export: true, source: false, compiled: false, editor: false },
            renderer: "svg",
            theme: "dark",
          },
        );
        finalize = () => result.finalize();
      } catch (err) {
        if (!cancelled) {
          setRenderError(
            err instanceof Error ? err.message : "Unable to render Vega-Lite chart.",
          );
        }
      }
    }

    void render();

    return () => {
      cancelled = true;
      finalize?.();
    };
  }, [chart]);

  return (
    <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4">
      <div className="mb-3 flex items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2 text-xs font-medium uppercase tracking-wider text-sky-400">
            <BarChart3 className="h-3.5 w-3.5" />
            <span>Chart Agent · Vega-Lite ({chart.chartType})</span>
          </div>
          <h4 className="mt-1 text-sm font-semibold text-slate-100">{chart.title}</h4>
          <p className="text-xs text-slate-400">{chart.description}</p>
        </div>
      </div>

      {renderError ? (
        <div className="rounded-lg border border-amber-500/30 bg-amber-950/30 p-3 text-xs text-amber-200">
          Chart render warning: {renderError}
        </div>
      ) : (
        <div ref={containerRef} className="w-full overflow-x-auto" />
      )}
    </div>
  );
}
