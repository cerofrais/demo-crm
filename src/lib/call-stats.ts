/**
 * The numbers behind the Calls screen's chart: how many calls each rep made,
 * per day, week or month, for exactly the calls the filters select.
 *
 * Days are Indian days (a call at 1 a.m. IST belongs to that day, not the one
 * before), weeks start on Monday and months are calendar months, so a quiet
 * stretch shows as an empty column rather than a gap.
 */
import { prisma } from "./prisma";
import { callsWhere, type CallsListFilter } from "./calls";
import { addDays, formatDay, istDay, monthStart, weekStartOf } from "./analytics/date-range";

export type Granularity = "day" | "week" | "month";
export type GranularityChoice = Granularity | "auto";

export const GRANULARITY_CHOICES: readonly GranularityChoice[] = ["auto", "day", "week", "month"];

export function parseGranularity(raw: string | null): GranularityChoice {
  return GRANULARITY_CHOICES.find((g) => g === raw) ?? "auto";
}

export interface CallStatRow {
  startedAt: Date;
  repKeycloakId: string | null;
  repName: string | null;
}

export interface CallStatRep {
  key: string;
  label: string;
  /** "unknown" is calls nobody took; "other" is the reps past the first seven. */
  kind: "value" | "unknown" | "other";
  total: number;
}

export interface CallStatBucket {
  key: string;
  /** Under the column. */
  label: string;
  /** In the tooltip. */
  title: string;
  total: number;
  /** One per rep, in the order of `reps`. */
  counts: number[];
}

export interface CallStats {
  /** Every call the filters select, not just the page on screen. */
  total: number;
  totalDurationSec: number;
  withRecording: number;
  requested: GranularityChoice;
  /** What the columns actually are: "auto" resolved, or coarsened when the span is huge. */
  granularity: Granularity;
  reps: CallStatRep[];
  buckets: CallStatBucket[];
}

/** Named reps drawn on their own; the rest share one "Other reps" colour. */
export const MAX_NAMED_REPS = 7;
/** More columns than this and the chart steps up to weeks, or months. */
const MAX_BUCKETS = 400;
/** Safety stop for a very long history; far above what the business makes. */
const MAX_ROWS = 200_000;

const NEXT_COARSER: Record<Granularity, Granularity | null> = { day: "week", week: "month", month: null };

const MONTH_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const weekday = new Intl.DateTimeFormat("en-GB", { weekday: "short", timeZone: "UTC" });
const monthLong = new Intl.DateTimeFormat("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });
const atMidnight = (day: string) => new Date(`${day}T00:00:00.000Z`);

const daysBetween = (a: string, b: string) => Math.round((atMidnight(b).getTime() - atMidnight(a).getTime()) / 86_400_000);

function keyOf(day: string, g: Granularity): string {
  return g === "day" ? day : g === "week" ? weekStartOf(day) : monthStart(day);
}

/** The first column starts the period; each next one follows it. */
function nextKey(key: string, g: Granularity): string {
  return g === "day" ? addDays(key, 1) : g === "week" ? addDays(key, 7) : monthStart(key, 1);
}

function keysBetween(first: string, last: string, g: Granularity): string[] {
  const out: string[] = [];
  const stop = keyOf(last, g);
  for (let k = keyOf(first, g); k <= stop; k = nextKey(k, g)) out.push(k);
  return out;
}

function autoGranularity(spanDays: number): Granularity {
  return spanDays <= 45 ? "day" : spanDays <= 210 ? "week" : "month";
}

function labels(key: string, g: Granularity, withYear: boolean): { label: string; title: string } {
  const [y, m, d] = key.split("-").map(Number);
  const yy = String(y).slice(2);
  if (g === "month") {
    return { label: `${MONTH_SHORT[m - 1]}${withYear ? ` ${yy}` : ""}`, title: monthLong.format(atMidnight(key)) };
  }
  const label = `${d} ${MONTH_SHORT[m - 1]}${withYear ? ` ${yy}` : ""}`;
  if (g === "day") return { label, title: `${weekday.format(atMidnight(key))} ${formatDay(key)}` };
  return { label, title: `Week of ${formatDay(key)} to ${formatDay(addDays(key, 6))}` };
}

/**
 * Counts `rows` into columns and reps.
 *
 * `range` is the filter's own first and last IST day, when it has them; an
 * open end runs to the first or last call (and to today for the last, so
 * "since 1 November" ends on today, not on the last call).
 */
export function buildCallStats(
  rows: CallStatRow[],
  range: { fromDay: string | null; toDay: string | null },
  requested: GranularityChoice,
  today: string,
): Pick<CallStats, "granularity" | "reps" | "buckets"> {
  const days = rows.map((r) => istDay(r.startedAt));
  const firstCall = days.reduce((a, b) => (b < a ? b : a), days[0] ?? today);
  const lastCall = days.reduce((a, b) => (b > a ? b : a), days[0] ?? today);
  const first = range.fromDay ?? firstCall;
  const last = range.toDay ?? (lastCall > today ? lastCall : today);

  // A range typed back to front still draws something.
  const [from, to] = first <= last ? [first, last] : [last, first];
  let granularity: Granularity = requested === "auto" ? autoGranularity(daysBetween(from, to) + 1) : requested;
  while (keysBetween(from, to, granularity).length > MAX_BUCKETS && NEXT_COARSER[granularity]) {
    granularity = NEXT_COARSER[granularity]!;
  }

  // Reps, busiest first. Calls nobody took are one series of their own.
  const perRep = new Map<string, { label: string; total: number; at: number }>();
  for (const r of rows) {
    const key = r.repKeycloakId ?? "";
    const seen = perRep.get(key) ?? { label: "", total: 0, at: 0 };
    seen.total += 1;
    // The newest name wins, so a renamed rep is one series, not two.
    if (r.repName && r.startedAt.getTime() >= seen.at) {
      seen.label = r.repName;
      seen.at = r.startedAt.getTime();
    }
    perRep.set(key, seen);
  }
  const named = [...perRep.entries()]
    .filter(([key]) => key !== "")
    .sort((a, b) => b[1].total - a[1].total || a[1].label.localeCompare(b[1].label));
  const shown = named.slice(0, MAX_NAMED_REPS);
  const rest = named.slice(MAX_NAMED_REPS);

  const reps: CallStatRep[] = shown.map(([key, v]) => ({ key, label: v.label || "Unnamed rep", kind: "value", total: v.total }));
  if (rest.length) {
    reps.push({ key: "__other", label: `Other reps (${rest.length})`, kind: "other", total: rest.reduce((n, [, v]) => n + v.total, 0) });
  }
  const unassigned = perRep.get("");
  if (unassigned) reps.push({ key: "__none", label: "No rep", kind: "unknown", total: unassigned.total });

  const column = new Map(reps.map((r, i) => [r.key, i]));
  const shownKeys = new Set(shown.map(([key]) => key));
  const keys = keysBetween(from, to, granularity);
  const withYear = from.slice(0, 4) !== to.slice(0, 4);
  const buckets: CallStatBucket[] = keys.map((key) => ({
    key,
    ...labels(key, granularity, withYear),
    total: 0,
    counts: reps.map(() => 0),
  }));
  const at = new Map(keys.map((k, i) => [k, i]));

  for (const r of rows) {
    const b = buckets[at.get(keyOf(istDay(r.startedAt), granularity)) ?? -1];
    // A call outside the drawn range cannot happen for a filtered query, but a
    // column must never be invented for it.
    if (!b) continue;
    const who = r.repKeycloakId === null ? "__none" : shownKeys.has(r.repKeycloakId) ? r.repKeycloakId : "__other";
    b.counts[column.get(who)!] += 1;
    b.total += 1;
  }

  return { granularity, reps, buckets };
}

export async function getCallStats(
  filter: CallsListFilter,
  requested: GranularityChoice,
  now: Date = new Date(),
): Promise<CallStats> {
  // A page cursor is for the list; the chart always counts the whole selection.
  const where = callsWhere({ ...filter, cursor: undefined });
  const [totals, withRecording, rows] = await Promise.all([
    prisma.call.aggregate({ where, _count: { _all: true }, _sum: { durationSec: true } }),
    prisma.call.count({ where: { AND: [where, { recordingUrl: { not: null } }] } }),
    prisma.call.findMany({
      where,
      select: { startedAt: true, repKeycloakId: true, repName: true },
      orderBy: { startedAt: "asc" },
      take: MAX_ROWS,
    }),
  ]);

  const built = buildCallStats(
    rows,
    {
      fromDay: filter.dateFrom ? istDay(filter.dateFrom) : null,
      toDay: filter.dateTo ? istDay(filter.dateTo) : null,
    },
    requested,
    istDay(now),
  );
  return {
    total: totals._count._all,
    totalDurationSec: totals._sum.durationSec ?? 0,
    withRecording,
    requested,
    ...built,
  };
}
