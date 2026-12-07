import type { AttendanceStatus } from "@prisma/client";
import { prisma } from "../prisma";
import { logger } from "../logger";
import { isFeatureEnabled } from "../features";
import { teamOfficeCredentials } from "./config";
import { cachedSource, liveSource, type DataSource } from "./freshness";
import { istDate } from "./portal-client";
import { lastSuccessfulSyncAt, parseApiDate, runSync } from "./sync";
import { isUnknownDay, statusFor } from "./status";
import {
  dailyBreakdown,
  monthlySeries,
  parseMetric,
  personStats,
  topBy,
  type DailyBreakdown,
  type Metric,
  type PersonDay,
  type PersonStats,
  type Ranked,
  type SeriesPoint,
} from "./analytics";
import { demoAttendanceAnalytics, demoAttendanceView, demoEmployeeMonth } from "./demo-view";

/** DEMO BRANCH: there is no database and no biometric device behind this
 *  build, so the two views below come from the demo store. */
const IS_DEMO = true;

/**
 * What the Attendance pages read.
 *
 * The rule, in one place: for TODAY, try TeamOffice first; whatever happens,
 * the page is then drawn from OUR tables, so a live read and a fallback
 * produce exactly the same shape and the page never has two code paths that
 * can disagree. A live read is "refresh the database, then read it" — which
 * also means every page view that reaches TeamOffice leaves our copy fresher
 * for the next person who cannot.
 *
 * Every response carries a DataSource saying which it was, so the page can
 * tell the reader when what they are looking at came from the local mirror
 * and may be behind. Past days are always served from our tables: the portal
 * only describes today, so there is nothing live to ask.
 */

export interface AttendanceRowView {
  empCode: string;
  name: string;
  department: string | null;
  designation: string | null;
  status: AttendanceStatus;
  late: boolean;
  inAt: Date | null;
  outAt: Date | null;
}

export interface AttendanceCounts {
  active: number;
  present: number;
  late: number;
  absent: number;
  weekOff: number;
  onLeave: number;
  /** People left out of every figure above because nothing usable was reported
   *  for this date — see AttendanceView.unknownRows. Not absent. */
  noRecord: number;
}

/** Someone we have nothing usable on for the selected date. Shown on their own
 *  tab and counted in nothing else. */
export interface UnknownPersonView {
  empCode: string;
  name: string;
  department: string | null;
  designation: string | null;
  /** The last date we hold a readable status for them, yyyy-mm-dd, or null. */
  lastKnownDate: string | null;
  /** Marked as not using the punch devices. */
  doesNotPunch: boolean;
}

export interface AttendanceView {
  date: string; // yyyy-mm-dd (IST calendar date)
  isToday: boolean;
  isFuture: boolean;
  source: DataSource;
  counts: AttendanceCounts;
  /** People with a readable status for the date — what every figure is drawn from. */
  rows: AttendanceRowView[];
  /** People with none. Kept out of `rows`, `counts` and the charts. */
  unknownRows: UnknownPersonView[];
  departments: Array<{ id: number; name: string }>;
}

/**
 * How recently a live read must have succeeded for us to skip asking again.
 * A page view should not cost a portal login; a minute is short enough that a
 * reload after somebody punches in still shows them, and long enough that ten
 * people opening the page together make one request between them.
 */
const LIVE_REUSE_MS = 60_000;
let lastLiveOkAt = 0;
let inFlight: Promise<{ ok: boolean; error: string | null }> | null = null;

/** Single-flight: concurrent page views share one portal login. */
async function refreshLive(): Promise<{ ok: boolean; error: string | null }> {
  if (Date.now() - lastLiveOkAt < LIVE_REUSE_MS) return { ok: true, error: null };
  if (inFlight) return inFlight;
  inFlight = (async () => {
    try {
      const result = await runSync();
      if (result.ok) lastLiveOkAt = Date.now();
      return { ok: result.ok, error: result.error };
    } finally {
      // Cleared on the next tick so callers awaiting the same promise all
      // resolve before a new one can start.
      setTimeout(() => {
        inFlight = null;
      }, 0);
    }
  })();
  return inFlight;
}

/** A page must not hang on somebody else's server. After this long the live
 *  read is abandoned FOR THIS VIEW (the sync keeps running in the background
 *  and still writes what it finds) and the mirror is shown, labelled as such. */
const LIVE_DEADLINE_MS = 15_000;

function withDeadline<T>(work: Promise<T>, fallback: T, ms: number): Promise<T> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(fallback), ms);
    work.then(
      (v) => {
        clearTimeout(timer);
        resolve(v);
      },
      () => {
        clearTimeout(timer);
        resolve(fallback);
      },
    );
  });
}

function dayRange(date: string): Date {
  return parseApiDate(date) ?? parseApiDate(istDate())!;
}

/**
 * The departments the filter offers: those with somebody active in them. The
 * sync only ever adds departments, so after TeamOffice renames one ("Doctors"
 * became "Medical") the old name stays in the table for good, and offering it
 * gives a filter that matches nobody.
 */
export function departmentsWithPeople() {
  return prisma.attendanceDepartment.findMany({
    where: { employees: { some: { active: true } } },
    orderBy: { name: "asc" },
    select: { id: true, name: true },
  });
}

export async function getAttendanceView(input: { date?: string; departmentId?: number | null }): Promise<AttendanceView> {
  // DEMO BRANCH: no Postgres mirror and no TeamOffice device behind this
  // build, so the view is assembled from the demo store instead.
  if (IS_DEMO) return demoAttendanceView(input);
  const today = istDate();
  const date = /^\d{4}-\d{2}-\d{2}$/.test(input.date ?? "") ? input.date! : today;
  const isToday = date === today;
  const isFuture = date > today;

  let source: DataSource;
  if (isToday && isFeatureEnabled("attendance") && teamOfficeCredentials()) {
    const live = await withDeadline(
      refreshLive(),
      { ok: false, error: `TeamOffice did not answer within ${LIVE_DEADLINE_MS / 1000} seconds` },
      LIVE_DEADLINE_MS,
    );
    source = live.ok
      ? liveSource()
      : cachedSource(await lastSuccessfulSyncAt(), live.error);
    if (!live.ok) logger.warn({ error: live.error }, "attendance: live read failed, serving from our database");
  } else if (isToday) {
    // No credentials (or the feature's sync is off): there is nothing to try,
    // so it is the mirror by definition. Said plainly rather than implying an
    // outage that is really a deployment choice.
    source = cachedSource(await lastSuccessfulSyncAt(), teamOfficeCredentials() ? null : "No TeamOffice credentials are set on this server");
  } else if (isFuture) {
    source = {
      ...cachedSource(null, null),
      freshness: "unavailable",
      message: "This date has not happened yet.",
    };
  } else {
    // A past date: always stored data, and its freshness is not in question —
    // yesterday does not go stale. Reported as cached with the date's own
    // last write, so "last updated" means the last time that day was touched.
    const last = await prisma.attendanceDay.aggregate({
      where: { date: dayRange(date) },
      _max: { syncedAt: true },
    });
    source = {
      ...cachedSource(last._max.syncedAt, null),
      freshness: last._max.syncedAt ? "cached" : "unavailable",
      message: last._max.syncedAt
        ? "Showing data saved in our own database for this date."
        : "Nothing is stored for this date. History is loaded from TeamOffice's daily reports; this date is from before it was loaded, or the load has not run yet.",
    };
  }

  const employees = await prisma.attendanceEmployee.findMany({
    where: {
      active: true,
      ...(input.departmentId ? { departmentId: input.departmentId } : {}),
    },
    include: {
      department: { select: { name: true } },
      designation: { select: { name: true } },
      days: { where: { date: dayRange(date) }, take: 1 },
    },
    orderBy: [{ name: "asc" }],
  });

  const all: AttendanceRowView[] = employees.map((e) => {
    const d = e.days[0];
    return {
      empCode: e.empCode,
      name: e.name,
      department: e.department?.name ?? null,
      designation: e.designation?.name ?? null,
      // No row is `unknown`, deliberately not `absent`: see AttendanceStatus.
      status: d ? statusFor(d, e.doesNotPunch) : "unknown",
      late: d?.late ?? false,
      inAt: d?.inAt ?? null,
      outAt: d?.outAt ?? null,
    };
  });
  // Unknown people are taken out before anything is counted, so no figure on
  // the page — totals, percentages, charts — can include them.
  const rows = all.filter((r) => !isUnknownDay(r.status));
  const unknown = all.filter((r) => isUnknownDay(r.status));

  // For somebody who does not punch, only a day with a punch counts as known.
  const nonPunchers = new Set(employees.filter((e) => e.doesNotPunch).map((e) => e.empCode));
  const lastKnown = unknown.length
    ? await prisma.attendanceDay.groupBy({
        by: ["empCode"],
        where: {
          empCode: { in: unknown.map((u) => u.empCode) },
          OR: [
            { status: { not: "unknown" }, empCode: { notIn: [...nonPunchers] } },
            { inAt: { not: null } },
            { outAt: { not: null } },
          ],
        },
        _max: { date: true },
      })
    : [];
  const lastKnownBy = new Map(lastKnown.map((l) => [l.empCode, l._max.date?.toISOString().slice(0, 10) ?? null]));
  const unknownRows: UnknownPersonView[] = unknown.map((u) => ({
    empCode: u.empCode,
    name: u.name,
    department: u.department,
    designation: u.designation,
    lastKnownDate: lastKnownBy.get(u.empCode) ?? null,
    doesNotPunch: nonPunchers.has(u.empCode),
  }));

  const count = (s: AttendanceStatus) => rows.filter((r) => r.status === s).length;
  const counts: AttendanceCounts = {
    active: rows.length,
    present: rows.filter((r) => r.status === "present" || r.status === "half_day" || r.status === "mis_punch").length,
    late: rows.filter((r) => r.late).length,
    absent: count("absent"),
    weekOff: count("weekly_off"),
    onLeave: count("on_leave"),
    noRecord: unknownRows.length,
  };

  const departments = await departmentsWithPeople();

  return { date, isToday, isFuture, source, counts, rows, unknownRows, departments };
}

export interface EmployeeDayView {
  date: string;
  status: AttendanceStatus;
  late: boolean;
  earlyOut: boolean;
  inAt: Date | null;
  outAt: Date | null;
  workedMinutes: number | null;
  overtimeMinutes: number | null;
  /** Came in on a week off. */
  workedOnOffDay: boolean;
  remark: string | null;
}

export interface EmployeeMonthView {
  employee: {
    empCode: string;
    name: string;
    active: boolean;
    department: string | null;
    designation: string | null;
    mobile: string | null;
    shift: string | null;
    dateOfJoining: Date | null;
    doesNotPunch: boolean;
  } | null;
  month: string; // yyyy-mm
  source: DataSource;
  days: EmployeeDayView[];
  stats: PersonStats;
  /** Month by month, newest first, for as far back as there is data. */
  history: Array<{ month: string; stats: PersonStats }>;
  /** The first and last month we hold anything for, for the month picker. */
  range: { first: string | null; last: string | null };
}

const minutesOfDay = (d: Date | null) => (d ? d.getUTCHours() * 60 + d.getUTCMinutes() : null);

interface StoredDay {
  date: Date;
  status: AttendanceStatus;
  late: boolean;
  earlyOut: boolean;
  inAt: Date | null;
  outAt: Date | null;
  workedMinutes: number | null;
  overtimeMinutes: number | null;
  rawStatus: string | null;
  raw: unknown;
}

function personDay(d: StoredDay): PersonDay {
  const raw = (d.raw ?? {}) as { workedOnOffDay?: boolean };
  return {
    date: d.date.toISOString().slice(0, 10),
    status: d.status,
    late: d.late,
    earlyOut: d.earlyOut,
    inMinutes: minutesOfDay(d.inAt),
    outMinutes: minutesOfDay(d.outAt),
    workedMinutes: d.workedMinutes,
    overtimeMinutes: d.overtimeMinutes,
    workedOnOffDay: raw.workedOnOffDay === true,
    noPunchRecord: d.rawStatus === "no-punch-record",
  };
}

/** One person's month — plus every month before it — from our tables. History
 *  only exists here: the portal's dashboard describes today and nothing else. */
export async function getEmployeeMonth(empCode: string, month?: string): Promise<EmployeeMonthView> {
  if (IS_DEMO) return demoEmployeeMonth(empCode, month);
  const ym = /^\d{4}-\d{2}$/.test(month ?? "") ? month! : istDate().slice(0, 7);

  const employee = await prisma.attendanceEmployee.findUnique({
    where: { empCode },
    include: { department: { select: { name: true } }, designation: { select: { name: true } } },
  });
  // One read of everything we hold for the person (a year is ~365 small rows),
  // sliced into months in memory: the month's days, the stats for each month,
  // and the picker's range all come out of the same rows.
  const stored: StoredDay[] = employee
    ? await prisma.attendanceDay.findMany({
        where: { empCode },
        orderBy: { date: "asc" },
        select: {
          date: true, status: true, late: true, earlyOut: true, inAt: true, outAt: true,
          workedMinutes: true, overtimeMinutes: true, rawStatus: true, raw: true,
        },
      })
    : [];
  const all = stored.map((d) => ({ ...d, status: statusFor(d, employee?.doesNotPunch ?? false) }));

  const byMonth = new Map<string, StoredDay[]>();
  for (const d of all) {
    const key = d.date.toISOString().slice(0, 7);
    byMonth.set(key, [...(byMonth.get(key) ?? []), d]);
  }
  const monthDays = byMonth.get(ym) ?? [];
  const last = await lastSuccessfulSyncAt();
  const months = [...byMonth.keys()].sort();

  return {
    employee: employee
      ? {
          empCode: employee.empCode,
          name: employee.name,
          active: employee.active,
          department: employee.department?.name ?? null,
          designation: employee.designation?.name ?? null,
          mobile: employee.mobile,
          shift: employee.shift,
          dateOfJoining: employee.dateOfJoining,
          doesNotPunch: employee.doesNotPunch,
        }
      : null,
    month: ym,
    source: cachedSource(last, null),
    days: monthDays.map((d) => ({
      date: d.date.toISOString().slice(0, 10),
      status: d.status,
      late: d.late,
      earlyOut: d.earlyOut,
      inAt: d.inAt,
      outAt: d.outAt,
      workedMinutes: d.workedMinutes,
      overtimeMinutes: d.overtimeMinutes,
      workedOnOffDay: ((d.raw ?? {}) as { workedOnOffDay?: boolean }).workedOnOffDay === true,
      remark: ((d.raw ?? {}) as { remark?: string | null }).remark ?? null,
    })),
    // An unreadable day is not evidence of anything, so it feeds no figure.
    stats: personStats(monthDays.filter((d) => !isUnknownDay(d.status)).map(personDay)),
    history: [...months].reverse().map((m) => ({
      month: m,
      stats: personStats(byMonth.get(m)!.filter((d) => !isUnknownDay(d.status)).map(personDay)),
    })),
    range: { first: months[0] ?? null, last: months[months.length - 1] ?? null },
  };
}

// ---------------------------------------------------------------------------
// The charts
// ---------------------------------------------------------------------------

export interface DepartmentRow {
  id: number | null;
  name: string;
  total: number;
  present: number;
  late: number;
  absent: number;
  /** Week off, leave, holiday, or nothing recorded. */
  other: number;
}

export interface AttendanceAnalytics {
  date: string;
  month: string;
  metric: Metric;
  /** The selected date, as one slice per kind of day. */
  daily: DailyBreakdown;
  /** The selected month, a point per day. */
  series: SeriesPoint[];
  /** The selected date, by department. */
  departments: DepartmentRow[];
  /** The selected month: who to look at. */
  attention: {
    late: Ranked[];
    absent: Ranked[];
    /** People with no punches at all this month — left out of the ranking. */
    noPunchPeople: number;
  };
}

const monthBounds = (ym: string) => {
  const [y, m] = ym.split("-").map(Number);
  return { from: new Date(Date.UTC(y, m - 1, 1)), to: new Date(Date.UTC(y, m, 1)) };
};

export async function getAttendanceAnalytics(input: {
  date: string;
  month?: string;
  metric?: string;
  departmentId?: number | null;
}): Promise<AttendanceAnalytics> {
  if (IS_DEMO) return demoAttendanceAnalytics(input);
  const month = /^\d{4}-\d{2}$/.test(input.month ?? "") ? input.month! : input.date.slice(0, 7);
  const metric = parseMetric(input.metric);
  const people = await prisma.attendanceEmployee.findMany({
    where: { active: true, ...(input.departmentId ? { departmentId: input.departmentId } : {}) },
    select: { empCode: true, name: true, departmentId: true, doesNotPunch: true, department: { select: { name: true } } },
  });
  const codes = people.map((p) => p.empCode);
  const { from, to } = monthBounds(month);

  const [storedMonth, storedDay] = await Promise.all([
    prisma.attendanceDay.findMany({
      where: { empCode: { in: codes }, date: { gte: from, lt: to } },
      select: { empCode: true, date: true, status: true, late: true, earlyOut: true, rawStatus: true, inAt: true, outAt: true },
    }),
    prisma.attendanceDay.findMany({
      where: { empCode: { in: codes }, date: dayRange(input.date) },
      select: { empCode: true, status: true, late: true, inAt: true, outAt: true },
    }),
  ]);
  const nonPunchers = new Set(people.filter((p) => p.doesNotPunch).map((p) => p.empCode));
  const asRead = <T extends { empCode: string; status: AttendanceStatus; inAt: Date | null; outAt: Date | null }>(r: T): T => ({
    ...r,
    status: statusFor(r, nonPunchers.has(r.empCode)),
  });
  const monthRows = storedMonth.map(asRead);
  const dayRows = storedDay.map(asRead);

  const facts = monthRows.filter((r) => !isUnknownDay(r.status)).map((r) => ({
    date: r.date.toISOString().slice(0, 10),
    status: r.status,
    late: r.late,
    earlyOut: r.earlyOut,
  }));

  const dayBy = new Map(dayRows.map((r) => [r.empCode, r]));
  // Only people with a readable status for the date are in the daily figures;
  // the rest are on the Unknown tab and counted nowhere.
  const known = people.filter((p) => !isUnknownDay(dayBy.get(p.empCode)?.status));
  const daily = dailyBreakdown(known.map((p) => dayBy.get(p.empCode) ?? null));

  const depts = new Map<number | null, DepartmentRow>();
  for (const p of known) {
    const row = depts.get(p.departmentId) ?? {
      id: p.departmentId, name: p.department?.name ?? "No department", total: 0, present: 0, late: 0, absent: 0, other: 0,
    };
    const d = dayBy.get(p.empCode) ?? null;
    row.total++;
    if (d && (d.status === "present" || d.status === "half_day" || d.status === "mis_punch")) {
      row.present++;
      if (d.late) row.late++;
    } else if (d?.status === "absent") row.absent++;
    else row.other++;
    depts.set(p.departmentId, row);
  }

  // Ranking absences: somebody TeamOffice has no punches for all month is
  // "absent" 30 times and would top the list every month, burying the people
  // whose absences are real news. They are counted, said so, and left out.
  const rowsBy = new Map<string, Array<{ status: AttendanceStatus; late: boolean; rawStatus: string | null }>>();
  for (const r of monthRows) {
    if (!isUnknownDay(r.status)) rowsBy.set(r.empCode, [...(rowsBy.get(r.empCode) ?? []), r]);
  }
  const noPunch = new Set(
    [...rowsBy].filter(([, rs]) => rs.length > 0 && rs.every((r) => r.rawStatus === "no-punch-record")).map(([c]) => c),
  );
  const ranked = people.map((p) => ({ empCode: p.empCode, name: p.name, days: rowsBy.get(p.empCode) ?? [] }));

  return {
    date: input.date,
    month,
    metric,
    daily,
    series: monthlySeries(facts, month),
    departments: [...depts.values()].sort((a, b) => a.name.localeCompare(b.name)),
    attention: {
      late: topBy(ranked, (d) => d.late),
      absent: topBy(ranked.filter((p) => !noPunch.has(p.empCode)), (d) => d.status === "absent"),
      noPunchPeople: noPunch.size,
    },
  };
}
