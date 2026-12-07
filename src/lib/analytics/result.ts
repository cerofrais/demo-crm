/** The answer to a widget, as the page receives it. Client-safe types. */
import type { Dimension, Metric } from "./schema";

export interface Cell {
  /** What the widget is counting. Null for a rate or average with nothing
   *  under it. */
  value: number | null;
  /** Leads, or visit rows. */
  records: number;
  /** Distinct guests, or distinct visitors. */
  people: number;
  /** Leads booked or converted. */
  won: number;
  /** Overnight visits of known length: what an average stay rests on. */
  stays: number;
}

export type BucketKind = "value" | "unknown" | "other";

export interface Bucket {
  key: string;
  label: string;
  kind: BucketKind;
}

export interface Group extends Bucket {
  total: Cell;
  /** One per series, in the same order. Empty when there is no split. */
  values: Cell[];
}

export interface Series extends Bucket {
  /** Counted by the database across all groups, never summed from the cells. */
  total: Cell;
}

export interface CoverageLine {
  field: string;
  known: number;
  total: number;
  /** The sentence shown under the chart. */
  text: string;
}

export interface WidgetResult {
  metric: Metric;
  /** "nights" is an average number of nights, to one decimal. */
  format: "count" | "percent" | "nights";
  /** What the number counts, in the plural. */
  unit: "leads" | "guests" | "visits" | "visitors" | "nights";
  groupBy: Dimension | null;
  splitBy: Dimension | null;
  groups: Group[];
  series: Series[];
  total: Cell;
  /** True when one lead or guest can be in several groups or series, so the
   *  parts add up to more than the total. */
  overlapping: boolean;
  coverage: CoverageLine[];
  notes: string[];
  rangeLabel: string;
  /** The filters in words; empty when only the date range applies. */
  filterSummary: string[];
  /** Visit rows left out by default, in words. Empty for leads, whose one
   *  exclusion (Non-Leads) is among the notes. */
  excluded: string[];
  /** Warnings that change how the chart should be read, shown beside it: a
   *  period still running, a percentage resting on a handful of records. */
  caveats: string[];
}

const NUMBER = new Intl.NumberFormat("en-IN");

export function formatCount(n: number): string {
  return NUMBER.format(n);
}

export function formatValue(value: number | null, format: WidgetResult["format"]): string {
  if (value == null) return "—";
  if (format === "percent") return `${NUMBER.format(value)}%`;
  return format === "nights" ? value.toFixed(1) : NUMBER.format(value);
}
