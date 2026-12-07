import type { AttendanceStatus } from "@prisma/client";
import { isAtWork, isWorkingDay } from "./status";

/**
 * The numbers behind the Attendance charts and the per-employee page.
 *
 * Pure functions over rows already read from our tables, so the same rules
 * produce the dashboard, the chart and a person's month, and so they can be
 * tested without a database. The rules are the ones status.ts already states:
 * a person is "present" if they were at work (half days and mis-punches
 * included), "absent" only for an unplanned absence, and week offs and
 * holidays are days nobody was expected in — left out of every percentage.
 */

export interface DayFacts {
  /** yyyy-mm-dd */
  date: string;
  status: AttendanceStatus;
  late: boolean;
  earlyOut: boolean;
}

// ---------------------------------------------------------------------------
// One day, everybody
// ---------------------------------------------------------------------------

export interface DailyBreakdown {
  total: number;
  onTime: number;
  late: number;
  absent: number;
  weekOff: number;
  holiday: number;
  onLeave: number;
  /** No record, or a status we could not read. */
  noRecord: number;
}

export function dailyBreakdown(rows: Array<{ status: AttendanceStatus; late: boolean } | null>): DailyBreakdown {
  const b: DailyBreakdown = { total: rows.length, onTime: 0, late: 0, absent: 0, weekOff: 0, holiday: 0, onLeave: 0, noRecord: 0 };
  for (const r of rows) {
    if (!r || r.status === "unknown") b.noRecord++;
    else if (isAtWork(r.status)) r.late ? b.late++ : b.onTime++;
    else if (r.status === "absent") b.absent++;
    else if (r.status === "weekly_off") b.weekOff++;
    else if (r.status === "holiday") b.holiday++;
    else if (r.status === "on_leave") b.onLeave++;
  }
  return b;
}

// ---------------------------------------------------------------------------
// One month, everybody — the bar chart
// ---------------------------------------------------------------------------

export type Metric = "present" | "absent" | "late" | "earlyOut";
export const METRICS: Array<{ key: Metric; label: string }> = [
  { key: "present", label: "Present" },
  { key: "absent", label: "Absent" },
  { key: "late", label: "Late arrivals" },
  { key: "earlyOut", label: "Early out" },
];
export function parseMetric(raw: string | undefined): Metric {
  return METRICS.some((m) => m.key === raw) ? (raw as Metric) : "present";
}

export interface SeriesPoint {
  date: string;
  /** 1–31 */
  day: number;
  present: number;
  absent: number;
  late: number;
  earlyOut: number;
  weekOff: number;
  onLeave: number;
  /** How many people have a row that day. Zero means the day has no data (not
   *  yet happened, or never recorded) and the chart leaves a gap rather than
   *  drawing a bar of zero, which would read as "nobody came". */
  recorded: number;
}

export function daysInMonth(ym: string): number {
  const [y, m] = ym.split("-").map(Number);
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

export function monthlySeries(days: DayFacts[], ym: string): SeriesPoint[] {
  const points: SeriesPoint[] = Array.from({ length: daysInMonth(ym) }, (_, i) => ({
    date: `${ym}-${String(i + 1).padStart(2, "0")}`,
    day: i + 1,
    present: 0, absent: 0, late: 0, earlyOut: 0, weekOff: 0, onLeave: 0, recorded: 0,
  }));
  for (const d of days) {
    const p = points[Number(d.date.slice(8, 10)) - 1];
    if (!p || !d.date.startsWith(ym)) continue;
    p.recorded++;
    if (isAtWork(d.status)) p.present++;
    if (d.status === "absent") p.absent++;
    if (d.status === "weekly_off") p.weekOff++;
    if (d.status === "on_leave") p.onLeave++;
    if (d.late) p.late++;
    if (d.earlyOut) p.earlyOut++;
  }
  return points;
}

// ---------------------------------------------------------------------------
// One person, one or many months
// ---------------------------------------------------------------------------

export interface PersonDay extends DayFacts {
  inMinutes: number | null; // minutes after midnight, clock as printed
  outMinutes: number | null;
  workedMinutes: number | null;
  overtimeMinutes: number | null;
  /** Came in on a week off. Counted as present but not against the person's
   *  working days, in either direction. */
  workedOnOffDay: boolean;
  /** TeamOffice had no punches for them at all this month. */
  noPunchRecord: boolean;
}

export interface PersonStats {
  /** Days with a record. */
  recorded: number;
  present: number;
  absent: number;
  late: number;
  earlyOut: number;
  weekOff: number;
  holiday: number;
  onLeave: number;
  /** Extra days worked on a week off — a bonus, kept out of the percentage. */
  workedOnOffDays: number;
  /** Days they were expected: recorded days minus week offs and holidays. */
  workingDays: number;
  /** Of those, the days they were at work. */
  presentOnWorkingDays: number;
  /** presentOnWorkingDays ÷ workingDays, 0–100, or null with nothing to divide. */
  attendancePct: number | null;
  /** Average over days with a punch. Null when there is no punch to average. */
  avgInMinutes: number | null;
  avgOutMinutes: number | null;
  workedMinutes: number;
  overtimeMinutes: number;
  /** Every recorded day is the "no punches all month" placeholder. */
  noPunchRecordOnly: boolean;
}

const avg = (xs: number[]) => (xs.length ? Math.round(xs.reduce((a, b) => a + b, 0) / xs.length) : null);

export function personStats(days: PersonDay[]): PersonStats {
  const s: PersonStats = {
    recorded: days.length, present: 0, absent: 0, late: 0, earlyOut: 0, weekOff: 0, holiday: 0, onLeave: 0,
    workedOnOffDays: 0, workingDays: 0, presentOnWorkingDays: 0, attendancePct: null,
    avgInMinutes: null, avgOutMinutes: null, workedMinutes: 0, overtimeMinutes: 0,
    noPunchRecordOnly: days.length > 0 && days.every((d) => d.noPunchRecord),
  };
  const ins: number[] = [];
  const outs: number[] = [];
  for (const d of days) {
    const atWork = isAtWork(d.status);
    if (atWork) s.present++;
    if (d.status === "absent") s.absent++;
    if (d.status === "weekly_off") s.weekOff++;
    if (d.status === "holiday") s.holiday++;
    if (d.status === "on_leave") s.onLeave++;
    if (d.late) s.late++;
    if (d.earlyOut) s.earlyOut++;
    if (d.workedOnOffDay) s.workedOnOffDays++;
    else if (isWorkingDay(d.status)) {
      s.workingDays++;
      if (atWork) s.presentOnWorkingDays++;
    }
    if (d.inMinutes != null) ins.push(d.inMinutes);
    if (d.outMinutes != null) outs.push(d.outMinutes);
    s.workedMinutes += d.workedMinutes ?? 0;
    s.overtimeMinutes += d.overtimeMinutes ?? 0;
  }
  s.avgInMinutes = avg(ins);
  s.avgOutMinutes = avg(outs);
  s.attendancePct = s.workingDays > 0 ? Math.round((s.presentOnWorkingDays / s.workingDays) * 100) : null;
  return s;
}

/** "09:42" from minutes after midnight. */
export function clockFromMinutes(m: number | null): string | null {
  if (m == null) return null;
  return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
}

// ---------------------------------------------------------------------------
// Who to look at
// ---------------------------------------------------------------------------

export interface Ranked {
  empCode: string;
  name: string;
  count: number;
}

/** The `n` people with the most of something this month; ties by name. Anyone
 *  with none is left out — a list of zeros is not a ranking. */
export function topBy(
  people: Array<{ empCode: string; name: string; days: Array<Pick<DayFacts, "status" | "late">> }>,
  pick: (d: Pick<DayFacts, "status" | "late">) => boolean,
  n = 5,
): Ranked[] {
  return people
    .map((p) => ({ empCode: p.empCode, name: p.name, count: p.days.filter(pick).length }))
    .filter((r) => r.count > 0)
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))
    .slice(0, n);
}
