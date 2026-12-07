/**
 * Dates, in India.
 *
 * Timestamps are stored as naive UTC and the business keeps IST (UTC+5:30,
 * no daylight saving), so "1 August" runs from 31 July 18:30 UTC to 1 August
 * 18:30 UTC. A lead that arrives at 2 a.m. belongs to that Indian day, not
 * the previous one. Everything here works on IST calendar days written as
 * YYYY-MM-DD and converts to UTC instants only at the edge.
 *
 * This deliberately does not reuse lib/report-range.ts, which has its own
 * presets (rolling windows ending now) and an inclusive upper bound. The IST
 * helpers are the Cresent report's.
 */
import { addDays, dayRangeBounds, istDay } from "@/lib/cresent-report-shape";
import type { DateFilter } from "./schema";

export { addDays, istDay };

export const IST_OFFSET_MINUTES = 330;

export interface ResolvedRange {
  /** First IST day counted; null for no lower limit. */
  fromDay: string | null;
  /** Last IST day counted, inclusive; null for no upper limit. */
  toDay: string | null;
  /** UTC instant, inclusive. */
  from: Date | null;
  /** UTC instant, exclusive. */
  to: Date | null;
  label: string;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "2026-08-01" → "1 Aug 2026" */
export function formatDay(day: string): string {
  const [y, m, d] = day.split("-").map(Number);
  return `${d} ${MONTHS[m - 1]} ${y}`;
}

/** The first of the month `offset` months from the one `day` is in. */
export function monthStart(day: string, offset = 0): string {
  const [y, m] = day.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1 + offset, 1)).toISOString().slice(0, 10);
}

/** Monday of the week `day` is in. */
export function weekStartOf(day: string): string {
  const dow = new Date(`${day}T00:00:00.000Z`).getUTCDay();
  return addDays(day, -((dow + 6) % 7));
}

export const PRESET_LABELS: Record<DateFilter["preset"], string> = {
  all: "All time",
  today: "Today",
  last_7_days: "Last 7 days",
  last_30_days: "Last 30 days",
  last_90_days: "Last 90 days",
  this_month: "This month",
  last_month: "Last month",
  last_12_months: "Last 12 months",
  this_year: "This calendar year",
  this_financial_year: "This financial year (Apr–Mar)",
  custom: "Custom dates",
};

function presetDays(filter: DateFilter, today: string): [string | null, string | null] {
  switch (filter.preset) {
    case "all":
      return [null, null];
    case "today":
      return [today, today];
    // "Last N days" is N whole IST days ending today.
    case "last_7_days":
      return [addDays(today, -6), today];
    case "last_30_days":
      return [addDays(today, -29), today];
    case "last_90_days":
      return [addDays(today, -89), today];
    case "this_month":
      return [monthStart(today), today];
    case "last_month":
      return [monthStart(today, -1), addDays(monthStart(today), -1)];
    // This month and the eleven before it, so a monthly chart has twelve whole
    // columns rather than thirteen with two half ones.
    case "last_12_months":
      return [monthStart(today, -11), today];
    case "this_year":
      return [`${today.slice(0, 4)}-01-01`, today];
    case "this_financial_year": {
      const year = Number(today.slice(0, 4)) - (today.slice(5, 7) < "04" ? 1 : 0);
      return [`${year}-04-01`, today];
    }
    case "custom":
      return [filter.from ?? null, filter.to ?? null];
  }
}

export function resolveDateRange(filter: DateFilter, now: Date): ResolvedRange {
  const [fromDay, toDay] = presetDays(filter, istDay(now));
  const from = fromDay ? dayRangeBounds(fromDay, fromDay).from : null;
  const to = toDay ? dayRangeBounds(toDay, toDay).to : null;
  let label = PRESET_LABELS[filter.preset];
  if (fromDay && toDay) {
    const span = fromDay === toDay ? formatDay(fromDay) : `${formatDay(fromDay)} – ${formatDay(toDay)}`;
    label = filter.preset === "custom" ? span : `${label} (${span})`;
  }
  return { fromDay, toDay, from, to, label };
}

/**
 * The window a visit question covers. Arrival dates are plain calendar dates,
 * compared as written, never shifted between time zones. A preset that ends
 * today is left open at the top, so bookings still to come are held back by the
 * upcoming switch — where they can be counted and reported — rather than
 * silently by the date range.
 */
export function resolveVisitRange(
  w: { filters: { date: DateFilter }; includeUpcoming: boolean },
  now: Date,
): { fromDay: string | null; toDay: string | null; today: string; label: string } {
  const today = istDay(now);
  const range = resolveDateRange(w.filters.date, now);
  const open = w.filters.date.preset !== "custom" && range.toDay === today;
  return {
    fromDay: range.fromDay,
    toDay: open ? null : range.toDay,
    today,
    label: w.includeUpcoming ? `${range.label}, upcoming included` : range.label,
  };
}

// ---------------------------------------------------------------------------
// Time buckets
// ---------------------------------------------------------------------------

/** Past this a filled-in axis is unreadable anyway; only the buckets that
 *  have data are drawn. */
export const MAX_FILLED_BUCKETS = 520;

/**
 * Every month or week from the first to the last, so a quiet one shows as zero
 * instead of vanishing and joining its neighbours up. Keys are the bucket's
 * first day. A range with a start fills from there; all-time starts at the
 * earliest data. Never runs past today.
 */
export function fillTimeBuckets(
  unit: "month" | "week",
  dataKeys: readonly string[],
  range: Pick<ResolvedRange, "fromDay" | "toDay">,
  now: Date,
): string[] {
  const sorted = [...dataKeys].sort();
  if (sorted.length === 0) return [];
  const startOf = unit === "month" ? (d: string) => monthStart(d) : weekStartOf;
  const next = unit === "month" ? (d: string) => monthStart(d, 1) : (d: string) => addDays(d, 7);

  const today = istDay(now);
  let first = range.fromDay ? startOf(range.fromDay) : sorted[0];
  let last = startOf(range.toDay && range.toDay < today ? range.toDay : today);
  // Data outside the computed ends (a lead dated in the future) is still shown.
  if (sorted[0] < first) first = sorted[0];
  if (sorted[sorted.length - 1] > last) last = sorted[sorted.length - 1];

  const out: string[] = [];
  for (let d = first; d <= last; d = next(d)) {
    out.push(d);
    if (out.length > MAX_FILLED_BUCKETS) return sorted;
  }
  return out;
}

export function timeBucketLabel(unit: "month" | "week", key: string): string {
  const [y, m, d] = key.split("-").map(Number);
  return unit === "month" ? `${MONTHS[m - 1]} ${y}` : `${d} ${MONTHS[m - 1]} ${String(y).slice(2)}`;
}

/** ISO day of week, Monday = 1. */
export const WEEKDAY_LABELS: Record<string, string> = {
  "1": "Monday",
  "2": "Tuesday",
  "3": "Wednesday",
  "4": "Thursday",
  "5": "Friday",
  "6": "Saturday",
  "7": "Sunday",
};
