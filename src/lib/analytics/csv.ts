/**
 * A widget's table and download. Client-safe.
 *
 * One layout for both, so the file says what the screen says. The coverage
 * lines and notes go into the download too: a spreadsheet forwarded on its own
 * should not lose the "age known for a quarter of these".
 */
import { toCsv } from "@/lib/csv";
import { dimensionLabel, METRIC_LABELS } from "./labels";
import { formatValue, type Cell, type WidgetResult } from "./result";

export interface TableData {
  headers: string[];
  rows: { label: string; muted: boolean; cells: (number | null)[] }[];
  totalRow: (number | null)[] | null;
  /** How each column's numbers are written. */
  formats: WidgetResult["format"][];
}

export function resultTable(r: WidgetResult): TableData {
  const metric = METRIC_LABELS[r.metric];
  const dataset = r.unit === "leads" || r.unit === "guests" ? "leads" : "visits";
  const firstHeader = r.groupBy ? dimensionLabel(r.groupBy, dataset) : "Measure";

  // A rate or an average always travels with what it was worked out from:
  // 100% of one lead and 100% of two hundred are not the same finding.
  const basis: { header: string; of: (c: Cell) => number }[] =
    r.metric === "conversion_rate"
      ? [
          { header: "Booked or converted", of: (c) => c.won },
          { header: "Leads", of: (c) => c.records },
        ]
      : r.metric === "avg_stay"
        ? [{ header: "Overnight visits of known length", of: (c) => c.stays }]
        : [];
  const ratio = basis.length > 0;
  const totalColumns = (c: Cell): (number | null)[] => [c.value, ...basis.map((b) => b.of(c))];
  const totalHeaders = [ratio || !r.series.length ? metric : "Total", ...basis.map((b) => b.header)];

  // A split rate also needs each cell's own base beside it.
  const cellBase = basis.length ? basis[basis.length - 1] : null;
  const seriesHeaders = r.series.flatMap((s) =>
    cellBase ? [s.label, `${s.label} — ${cellBase.header.toLowerCase()}`] : [s.label],
  );
  const seriesColumns = (cells: readonly Cell[]): (number | null)[] =>
    cells.flatMap((c) => (cellBase ? [c.value, cellBase.of(c)] : [c.value]));

  const headers = [firstHeader, ...seriesHeaders, ...totalHeaders];
  const formats: WidgetResult["format"][] = [
    ...r.series.flatMap(() => (cellBase ? [r.format, "count" as const] : [r.format])),
    r.format,
    ...basis.map(() => "count" as const),
  ];

  if (!r.groupBy) {
    return { headers, formats, totalRow: null, rows: [{ label: metric, muted: false, cells: totalColumns(r.total) }] };
  }

  const rows = r.groups.map((g) => ({
    label: g.label,
    muted: g.kind !== "value",
    cells: [...seriesColumns(g.values), ...totalColumns(g.total)],
  }));

  // Totals are counted by the database, never summed from the rows: with
  // distinct people or tags the rows overlap.
  const totalRow = rows.length ? [...seriesColumns(r.series.map((s) => s.total)), ...totalColumns(r.total)] : null;
  return { headers, formats, rows, totalRow };
}

/**
 * A cell that starts like a formula is run by Excel when the file is opened,
 * and city and campaign names can come from a public web form. A leading
 * apostrophe makes it plain text.
 */
export function safeCsvText(value: string): string {
  return /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
}

export function resultCsv(title: string, r: WidgetResult): string {
  const table = resultTable(r);
  // Counts stay bare numbers so a spreadsheet can add them up.
  const cell = (v: number | null, i: number) =>
    v == null ? "" : table.formats[i] === "count" ? v : formatValue(v, table.formats[i]);
  const rows: (string | number | null)[][] = table.rows.map((row) => [safeCsvText(row.label), ...row.cells.map(cell)]);
  if (table.totalRow) rows.push(["Total", ...table.totalRow.map(cell)]);

  const pad = (text: string) => [safeCsvText(text), ...table.headers.slice(1).map(() => "")];
  rows.push(pad(""), pad(title), pad(`${METRIC_LABELS[r.metric]} · ${r.rangeLabel}`));
  if (r.filterSummary.length) rows.push(pad(`Filtered to — ${r.filterSummary.join("; ")}`));
  for (const caveat of r.caveats) rows.push(pad(caveat));
  if (r.excluded.length) rows.push(pad(`Left out — ${r.excluded.join("; ")}`));
  for (const line of r.coverage) rows.push(pad(line.text));
  for (const note of r.notes) rows.push(pad(note));

  return toCsv(table.headers.map(safeCsvText), rows);
}

export function csvFilename(title: string): string {
  const slug = title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60);
  return `${slug || "widget"}.csv`;
}
