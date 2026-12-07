/**
 * Shared date-range resolution for the Reports tab's API routes — the
 * Performance table and the Source × stage matrix both filter on the same
 * period/custom-range picker, so they need identical resolution logic.
 */
import { dayRangeBounds } from "./cresent-report-shape";

export interface ReportRange {
  start: Date;
  end: Date;
  /** Resolved label — "custom" whenever a valid startDate/endDate pair was
   *  given, even if the caller also passed a `period`. */
  period: string;
}

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

/**
 * One end of a date range, shared with the Calls route. A bare YYYY-MM-DD (what a date input sends) means
 * that whole day in IST, so it resolves to the day's first or last
 * millisecond. Anything else is read as the exact instant it names.
 */
export function parseRangeBound(raw: string, edge: "start" | "end"): Date {
  if (!DATE_ONLY.test(raw) || isNaN(Date.parse(raw))) return new Date(raw);
  const { from, to } = dayRangeBounds(raw, raw);
  // `to` is the next IST midnight; callers filter with an inclusive `lte`.
  return edge === "start" ? from : new Date(to.getTime() - 1);
}

/**
 * A custom range (both dates present and valid) always wins over `period`.
 * `start` and `end` are both inclusive.
 */
export function resolveReportRange(searchParams: URLSearchParams): ReportRange {
  const rawStart = searchParams.get("startDate");
  const rawEnd = searchParams.get("endDate");
  const customStart = rawStart ? parseRangeBound(rawStart, "start") : null;
  const customEnd = rawEnd ? parseRangeBound(rawEnd, "end") : null;
  const hasCustomRange =
    !!customStart && !!customEnd && !isNaN(customStart.getTime()) && !isNaN(customEnd.getTime());

  const period = searchParams.get("period") ?? "week";
  let start: Date;
  let end = new Date();
  if (hasCustomRange) {
    start = customStart!;
    end = customEnd!;
  } else {
    start = new Date();
    if (period === "day") start.setDate(start.getDate() - 1);
    else if (period === "week") start.setDate(start.getDate() - 7);
    else if (period === "month") start.setMonth(start.getMonth() - 1);
    else start.setFullYear(start.getFullYear() - 50); // "all"
  }
  return { start, end, period: hasCustomRange ? "custom" : period };
}
