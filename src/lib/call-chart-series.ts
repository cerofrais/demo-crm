/**
 * Which lines the Calls chart draws, given which reps are switched on.
 *
 * Kept apart from the component (and from call-stats.ts, which reaches the
 * database) so it can be tested and imported by the browser.
 */
import type { CallStats } from "./call-stats";

export const TOTAL_KEY = "__total";

export interface ChartLine {
  key: string;
  label: string;
  kind: "value" | "unknown" | "other" | "total";
  /** One count per column, in the order of `stats.buckets`. */
  counts: number[];
}

export interface ChartLines {
  lines: ChartLine[];
  /** The tallest point on any line drawn, for the count axis. */
  max: number;
}

/**
 * One line per rep that is not hidden, in the order of `stats.reps` (busiest
 * first), plus, when asked, a total line: the sum of the reps that are shown,
 * so switching reps off moves the total with them.
 */
export function chartLines(stats: CallStats, hidden: ReadonlySet<string>, showTotal: boolean): ChartLines {
  const lines: ChartLine[] = [];
  stats.reps.forEach((rep, j) => {
    if (hidden.has(rep.key)) return;
    lines.push({ key: rep.key, label: rep.label, kind: rep.kind, counts: stats.buckets.map((b) => b.counts[j]) });
  });
  if (showTotal) {
    lines.push({
      key: TOTAL_KEY,
      label: "Total",
      kind: "total",
      counts: stats.buckets.map((_, i) => lines.reduce((n, l) => n + l.counts[i], 0)),
    });
  }
  return { lines, max: Math.max(0, ...lines.flatMap((l) => l.counts)) };
}
