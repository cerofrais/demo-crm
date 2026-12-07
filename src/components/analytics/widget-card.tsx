"use client";

import * as React from "react";
import { ArrowDown, ArrowUp, BarChart3, Download, Pencil, Table2, Trash2 } from "lucide-react";
import { Button, Card, Select } from "@/components/ui";
import { cn } from "@/lib/utils";
import { csvFilename, resultCsv } from "@/lib/analytics/csv";
import { METRIC_LABELS, SIZE_LABELS } from "@/lib/analytics/labels";
import { WIDGET_SIZES, type Widget, type WidgetSize } from "@/lib/analytics/schema";
import { askWidget, useWidgetResult } from "./use-widget-result";
import { WidgetView } from "./widget-view";

/** Spelled out in full so Tailwind can see them. */
export const SIZE_CLASSES: Record<WidgetSize, string> = {
  small: "md:col-span-3 xl:col-span-4",
  medium: "md:col-span-6 xl:col-span-6",
  wide: "md:col-span-6 xl:col-span-8",
  full: "md:col-span-6 xl:col-span-12",
};

export interface ArrangeControls {
  isFirst: boolean;
  isLast: boolean;
  busy: boolean;
  onMove: (by: -1 | 1) => void;
  onResize: (size: WidgetSize) => void;
  onRemove: () => void;
}

function downloadText(filename: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: "text/csv;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export function WidgetCard({
  widget,
  ignoreLost,
  refreshKey,
  onEdit,
  arrange,
}: {
  widget: Widget;
  /** The page's own switch: leave Lost / Dead out of what is shown, without
   *  changing the saved widget. */
  ignoreLost: boolean;
  refreshKey: number;
  /** Absent for people who may look but not change. */
  onEdit?: () => void;
  arrange?: ArrangeControls;
}) {
  const question = ignoreLost && widget.dataset === "leads" ? { ...widget, excludeLost: true } : widget;
  const { answered, loading, error, reload } = useWidgetResult(question, refreshKey);
  const [asTable, setAsTable] = React.useState(false);
  const [downloading, setDownloading] = React.useState(false);
  const [downloadError, setDownloadError] = React.useState<string | null>(null);
  const canToggle = widget.chart !== "table";

  async function download() {
    setDownloading(true);
    setDownloadError(null);
    try {
      // Asked again with nothing folded into "Other": the file lists every one.
      const full = await askWidget(question, true);
      downloadText(csvFilename(widget.title), resultCsv(widget.title, full));
    } catch (err) {
      setDownloadError(err instanceof Error ? err.message : "Download failed.");
    } finally {
      setDownloading(false);
    }
  }

  return (
    <Card className={cn("flex min-w-0 flex-col p-4", SIZE_CLASSES[widget.size])}>
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <h2 className="break-words text-sm font-semibold text-foreground">{widget.title}</h2>
          <p className="text-xs text-muted-foreground">
            {METRIC_LABELS[widget.metric]}
            {answered && ` · ${answered.result.rangeLabel}`}
          </p>
        </div>
        <div className="flex shrink-0 items-center">
          {canToggle && (
            <Button
              variant="ghost"
              size="icon"
              onClick={() => setAsTable((v) => !v)}
              aria-pressed={asTable}
              aria-label={asTable ? "Show chart" : "Show as table"}
              title={asTable ? "Show chart" : "Show as table"}
            >
              {asTable ? <BarChart3 className="h-4 w-4" /> : <Table2 className="h-4 w-4" />}
            </Button>
          )}
          <Button
            variant="ghost"
            size="icon"
            onClick={download}
            disabled={downloading || !answered}
            aria-label="Download CSV"
            title="Download CSV"
          >
            <Download className="h-4 w-4" />
          </Button>
          {onEdit && (
            <Button variant="ghost" size="icon" onClick={onEdit} aria-label={`Edit ${widget.title}`} title="Edit">
              <Pencil className="h-4 w-4" />
            </Button>
          )}
        </div>
      </div>

      {arrange && (
        <div className="mt-2 flex flex-wrap items-center gap-1 rounded-md bg-secondary p-1.5">
          <Button variant="ghost" size="icon" disabled={arrange.busy || arrange.isFirst} onClick={() => arrange.onMove(-1)} aria-label="Move earlier" title="Move earlier">
            <ArrowUp className="h-4 w-4" />
          </Button>
          <Button variant="ghost" size="icon" disabled={arrange.busy || arrange.isLast} onClick={() => arrange.onMove(1)} aria-label="Move later" title="Move later">
            <ArrowDown className="h-4 w-4" />
          </Button>
          <Select
            className="w-auto min-w-0 flex-1"
            value={widget.size}
            disabled={arrange.busy}
            aria-label="Widget size"
            onChange={(e) => arrange.onResize(e.target.value as WidgetSize)}
          >
            {WIDGET_SIZES.map((s) => (
              <option key={s} value={s}>
                {SIZE_LABELS[s]}
              </option>
            ))}
          </Select>
          <Button variant="ghost" size="icon" disabled={arrange.busy} onClick={arrange.onRemove} aria-label="Remove widget" title="Remove">
            <Trash2 className="h-4 w-4 text-destructive" />
          </Button>
        </div>
      )}

      <div className={cn("mt-3 min-w-0 transition-opacity", loading && answered && "opacity-60")} aria-busy={loading}>
        {error && (
          <div className="mb-2 rounded-md border border-destructive/40 px-3 py-2 text-xs text-destructive" role="alert">
            {error}{" "}
            <button className="underline" onClick={reload}>
              Try again
            </button>
          </div>
        )}
        {downloadError && (
          <p className="mb-2 text-xs text-destructive" role="alert">
            {downloadError}
          </p>
        )}
        {answered ? (
          <WidgetView widget={answered.widget} result={answered.result} asTable={asTable} />
        ) : (
          !error && <p className="py-8 text-center text-sm text-muted-foreground">Loading…</p>
        )}
      </div>
    </Card>
  );
}
