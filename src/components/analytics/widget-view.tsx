"use client";

/** A widget's answer: the chart or its table, then how complete the data is.
 *  Used by the dashboard cards and by the builder's preview. */
import { cn } from "@/lib/utils";
import { resultTable } from "@/lib/analytics/csv";
import { formatValue, type WidgetResult } from "@/lib/analytics/result";
import type { Widget } from "@/lib/analytics/schema";
import { BigNumber, ColumnChart, DonutChart, HorizontalBarChart, LineChart } from "./charts";

export function DataTable({ result }: { result: WidgetResult }) {
  const table = resultTable(result);
  const cell = (v: number | null, i: number) => formatValue(v, table.formats[i]);
  return (
    <div className="max-h-80 overflow-auto rounded-md border border-border">
      <table className="w-full text-xs">
        <thead className="sticky top-0 z-10 bg-secondary">
          <tr>
            {table.headers.map((h, i) => (
              <th
                key={i}
                scope="col"
                className={cn("px-2.5 py-2 font-semibold", i === 0 ? "sticky left-0 bg-secondary text-left" : "text-right")}
              >
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {table.rows.map((row, r) => (
            <tr key={r} className="border-t border-border">
              <th
                scope="row"
                className={cn(
                  "sticky left-0 max-w-[14rem] break-words bg-card px-2.5 py-1.5 text-left font-normal",
                  row.muted && "text-muted-foreground",
                )}
              >
                {row.label}
              </th>
              {row.cells.map((v, i) => (
                <td key={i} className="px-2.5 py-1.5 text-right tabular-nums">
                  {cell(v, i)}
                </td>
              ))}
            </tr>
          ))}
          {table.totalRow && (
            <tr className="border-t border-border bg-secondary/60 font-semibold">
              <th scope="row" className="sticky left-0 bg-secondary px-2.5 py-1.5 text-left">
                {result.overlapping ? "Total (counted once)" : "Total"}
              </th>
              {table.totalRow.map((v, i) => (
                <td key={i} className="px-2.5 py-1.5 text-right tabular-nums">
                  {v == null ? "" : cell(v, i)}
                </td>
              ))}
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}

function Body({ widget, result, asTable }: { widget: Widget; result: WidgetResult; asTable: boolean }) {
  if (result.total.records === 0) {
    return (
      <p className="py-8 text-center text-sm text-muted-foreground">
        No {widget.dataset} match this question.
      </p>
    );
  }
  if (widget.chart === "number" && !asTable) return <BigNumber result={result} />;
  if (asTable || widget.chart === "table") return <DataTable result={result} />;

  const bandCount = widget.ageBands.length + 1;
  switch (widget.chart) {
    case "bar":
      return <ColumnChart result={result} bandCount={bandCount} stacked={false} />;
    case "stacked_bar":
      return <ColumnChart result={result} bandCount={bandCount} stacked />;
    case "horizontal_bar":
      return <HorizontalBarChart result={result} bandCount={bandCount} />;
    case "line":
      return <LineChart result={result} bandCount={bandCount} />;
    case "donut":
      return <DonutChart result={result} bandCount={bandCount} />;
    default:
      return <DataTable result={result} />;
  }
}

export function WidgetView({
  widget,
  result,
  asTable = false,
}: {
  /** The widget the result was asked with — during a refetch, the previous one. */
  widget: Widget;
  result: WidgetResult;
  asTable?: boolean;
}) {
  return (
    <div>
      {result.filterSummary.length > 0 && (
        <p className="mb-2 break-words text-xs text-muted-foreground">Filtered to — {result.filterSummary.join(" · ")}</p>
      )}
      <Body widget={widget} result={result} asTable={asTable} />
      <div className="mt-3 space-y-1 border-t border-border pt-2 text-[11px] leading-snug text-muted-foreground">
        {result.caveats.map((c) => (
          <p key={c} className="text-foreground">
            {c}
          </p>
        ))}
        {result.excluded.length > 0 && <p className="text-foreground">Left out: {result.excluded.join(" · ")}.</p>}
        {result.coverage.map((line) => (
          <p key={line.field} className="flex items-start gap-1.5">
            {/* A small meter: how much of the data this answer rests on. */}
            <span aria-hidden className="mt-1 h-1.5 w-8 shrink-0 overflow-hidden rounded-full bg-muted">
              <span
                className="block h-full bg-muted-foreground"
                style={{ width: `${line.total ? (line.known / line.total) * 100 : 0}%` }}
              />
            </span>
            <span>{line.text}</span>
          </p>
        ))}
        {result.coverage.length === 0 && (
          <p>
            Based on {formatValue(result.total.records, "count")} {widget.dataset.slice(0, -1)}
            {result.total.records === 1 ? "" : "s"}.
          </p>
        )}
        {result.notes.length > 0 && (
          <details>
            <summary className="cursor-pointer select-none py-0.5 underline-offset-2 hover:underline">
              About these numbers
            </summary>
            <ul className="mt-1 list-disc space-y-1 pl-4">
              {result.notes.map((note) => (
                <li key={note}>{note}</li>
              ))}
            </ul>
          </details>
        )}
      </div>
    </div>
  );
}
