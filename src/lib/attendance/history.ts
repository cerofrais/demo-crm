import { randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import { prisma } from "../prisma";
import { logger } from "../logger";
import { isFeatureEnabled } from "../features";
import { teamOfficeConfig, teamOfficeCredentials } from "./config";
import { fetchDailyReport } from "./daily-report";
import { istDate, PortalSession } from "./portal-client";
import { parseDailyReport, toDayRecord } from "./report-parse";
import { clockToDate, dayStart, parseApiDate, runSync, type SyncResult } from "./sync";
import { TeamOfficeError, TeamOfficeNotConfiguredError } from "./teamoffice-client";

/**
 * History: the days before today.
 *
 * The portal's dashboard only describes TODAY, which is what the hourly sync
 * reads. Everything earlier comes from the Daily Performance report — the same
 * Excel download as Reports ▸ Daily Report ▸ Daily Performance — one date at a
 * time. Its rows are final in a way the dashboard's are not (it is what
 * TeamOffice itself reports from), so for every day BEFORE today it is the
 * authority and the dashboard row is overwritten.
 *
 * Not the Monthly Report: for December 2026 that sheet gave each person the
 * next employee's punches. See report-parse.ts.
 *
 * Today and the future are never written from here: a report for today is
 * still being filled in and would mark the people who have not arrived yet as
 * absent.
 *
 * Writes are an UPSERT, like the live sync: TeamOffice revises past days (a
 * late-approved manual punch), so re-reading a day is how a revision arrives,
 * and a run that dies halfway leaves the old rows, not a hole.
 */

const DAY = 86_400_000;

export interface DayResult {
  /** yyyy-mm-dd */
  date: string;
  /** People the report had a row for. */
  inReport: number;
  /** Active people the report omitted — nobody punches for them. */
  noPunch: number;
  days: number;
  /** Of those rows, how many already stored differ in status, in or out. */
  changed: number;
}

export interface HistoryResult {
  days: DayResult[];
  daysWritten: number;
}

const ymd = (d: Date) => d.toISOString().slice(0, 10);

/** Every yyyy-mm-dd from `from` to `to`, inclusive. */
export function daysBetween(from: string, to: string): string[] {
  const out: string[] = [];
  for (let t = Date.parse(from); t <= Date.parse(to); t += DAY) out.push(ymd(new Date(t)));
  return out;
}

/** The `n` days before `today` (yyyy-mm-dd), oldest first. Today is never one of them. */
export function lastDaysBefore(today: string, n: number): string[] {
  const t = Date.parse(today);
  return daysBetween(ymd(new Date(t - n * DAY)), ymd(new Date(t - DAY)));
}

/** The first of the month that `from` (yyyy-mm) starts, as a date. */
export const monthFirstDay = (month: string) => `${month}-01`;

interface Row {
  empCode: string;
  date: Date;
  status: string;
  late: boolean;
  earlyOut: boolean;
  inAt: Date | null;
  outAt: Date | null;
  workedMinutes: number | null;
  overtimeMinutes: number | null;
  rawStatus: string;
  raw: object;
}

/** Batched INSERT … ON CONFLICT: one round trip per chunk, not per row. */
async function upsertRows(rows: Row[]): Promise<void> {
  const now = new Date();
  for (let i = 0; i < rows.length; i += 400) {
    const values = rows.slice(i, i + 400).map(
      (r) =>
        Prisma.sql`(${randomUUID()}, ${r.empCode}, ${r.date}, ${r.status}::"AttendanceStatus", ${r.inAt}, ${r.outAt}, ${r.late}, ${r.earlyOut}, ${r.workedMinutes}, ${r.overtimeMinutes}, ${r.rawStatus}, ${JSON.stringify(r.raw)}::jsonb, ${now})`,
    );
    await prisma.$executeRaw`
      INSERT INTO "AttendanceDay"
        ("id", "empCode", "date", "status", "inAt", "outAt", "late", "earlyOut", "workedMinutes", "overtimeMinutes", "rawStatus", "raw", "syncedAt")
      VALUES ${Prisma.join(values)}
      ON CONFLICT ("empCode", "date") DO UPDATE SET
        "status" = EXCLUDED."status",
        "inAt" = EXCLUDED."inAt",
        "outAt" = EXCLUDED."outAt",
        "late" = EXCLUDED."late",
        "earlyOut" = EXCLUDED."earlyOut",
        "workedMinutes" = EXCLUDED."workedMinutes",
        "overtimeMinutes" = EXCLUDED."overtimeMinutes",
        "rawStatus" = EXCLUDED."rawStatus",
        "raw" = EXCLUDED."raw",
        "syncedAt" = EXCLUDED."syncedAt"`;
  }
}

/**
 * Read the given days from the portal and store them. Days that are not
 * before today are left out. `apply: false` does everything except the write,
 * for a dry run.
 */
export async function syncHistory(input: {
  days: string[];
  apply?: boolean;
  today?: string;
  session?: PortalSession;
}): Promise<HistoryResult> {
  const apply = input.apply ?? true;
  const todayStr = input.today ?? istDate();

  const creds = teamOfficeCredentials();
  if (!creds) throw new TeamOfficeNotConfiguredError();
  const session = input.session ?? new PortalSession();
  if (!input.session) await session.login(creds);

  // The people we ask about: the active roster. The report is per employee, so
  // somebody missing from our roster could not be read, and somebody inactive
  // is not on the dashboard either.
  const roster = await prisma.attendanceEmployee.findMany({
    where: { active: true },
    select: { empCode: true, dateOfJoining: true },
  });
  if (!roster.length) throw new TeamOfficeError("attendance history: no active employees to read — import the roster first");
  const empCodes = roster.map((e) => e.empCode);
  const known = new Set(empCodes);
  // The first day we have for each person. Somebody the report leaves out, with
  // no joining date on file, is only stored absent from the day we first saw
  // them: reading an older day must not invent absences for people who were
  // not here yet (eight joined in November and have nothing earlier).
  const firstSeen = new Map(
    (await prisma.attendanceDay.groupBy({ by: ["empCode"], _min: { date: true } })).map((r) => [r.empCode, r._min.date]),
  );

  const results: DayResult[] = [];
  let daysWritten = 0;

  for (const day of [...new Set(input.days)].filter((d) => d < todayStr).sort()) {
    const date = parseApiDate(day)!;
    const report = await fetchDailyReport(session, { date: day, empCodes });
    const read = parseDailyReport(report.sheets[0] ?? []);
    // An empty report for a day with a roster is a changed page or a failed
    // report, not a day on which nobody was listed. Refuse to write
    // "everybody absent" on the strength of it.
    if (read.employees.length === 0) {
      throw new TeamOfficeError(`attendance history: the ${day} report listed no employees — has the report changed?`);
    }
    // A report for another date would be filed under this one, which is how a
    // whole day of somebody else's punches ends up on the wrong person.
    if (read.date !== day) {
      throw new TeamOfficeError(`attendance history: asked for ${day} but the report is for ${read.date ?? "an unknown date"}`);
    }
    if (read.summaryMismatches.length) {
      logger.warn({ day, departments: read.summaryMismatches }, "attendance history: a department's own totals disagree with its rows");
    }

    const rows: Row[] = [];
    const reported = new Set<string>();
    for (const e of read.employees) {
      if (!known.has(e.empCode)) continue;
      reported.add(e.empCode);
      const d = e.day;
      const rec = toDayRecord(d);
      rows.push({
        empCode: e.empCode,
        date,
        status: rec.status,
        late: rec.late,
        earlyOut: rec.earlyOut,
        inAt: clockToDate(date, d.inTime),
        outAt: clockToDate(date, d.outTime),
        workedMinutes: d.workedMinutes,
        overtimeMinutes: d.overtimeMinutes,
        rawStatus: d.rawStatus,
        raw: { shift: d.shift, remark: d.remark, lessMinutes: d.lessMinutes, workedOnOffDay: rec.workedOnOffDay },
      });
    }

    // Active people the report leaves out are people who have never punched.
    // TeamOffice itself counts them absent every day, so they are stored
    // absent, marked as such, from the day they joined (or, with no joining
    // date, from the first day we have for them).
    let noPunch = 0;
    for (const e of roster) {
      if (reported.has(e.empCode)) continue;
      noPunch++;
      const start = e.dateOfJoining ?? firstSeen.get(e.empCode) ?? null;
      if (!start || dayStart(start).getTime() > date.getTime()) continue;
      rows.push({
        empCode: e.empCode,
        date,
        status: "absent",
        late: false,
        earlyOut: false,
        inAt: null,
        outAt: null,
        workedMinutes: null,
        overtimeMinutes: null,
        rawStatus: "no-punch-record",
        raw: { reason: "not in the daily report: no punch record" },
      });
    }

    // What is stored now, so a run can say how much it corrects. Compared on
    // what people see: the status and the two clock times.
    const stored = new Map(
      (await prisma.attendanceDay.findMany({ where: { date }, select: { empCode: true, status: true, inAt: true, outAt: true } })).map(
        (r) => [r.empCode, r],
      ),
    );
    const time = (d: Date | null | undefined) => (d ? d.getTime() : null);
    const changed = rows.filter((r) => {
      const was = stored.get(r.empCode);
      return !was || was.status !== r.status || time(was.inAt) !== time(r.inAt) || time(was.outAt) !== time(r.outAt);
    }).length;

    if (apply) await upsertRows(rows);
    daysWritten += rows.length;
    results.push({ date: day, inReport: reported.size, noPunch, days: rows.length, changed });
    logger.info({ day, inReport: reported.size, noPunch, rows: rows.length, changed, apply }, "attendance history: day read");
  }
  return { days: results, daysWritten };
}

/** syncHistory as a recorded run: a failure is visible, never silent. */
export async function runHistorySync(days?: string[]): Promise<{ ok: boolean; daysWritten: number; error: string | null }> {
  const list = days ?? lastDaysBefore(istDate(), teamOfficeConfig.historyDays);
  const started = Date.now();
  const run = await prisma.attendanceSyncRun.create({
    data: { transport: teamOfficeConfig.transport, scope: `history ${list[0] ?? ""}..${list[list.length - 1] ?? ""}` },
    select: { id: true },
  });
  try {
    const result = await syncHistory({ days: list });
    await prisma.attendanceSyncRun.update({
      where: { id: run.id },
      data: { ok: true, finishedAt: new Date(), daysUpserted: result.daysWritten, durationMs: Date.now() - started },
    });
    return { ok: true, daysWritten: result.daysWritten, error: null };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    await prisma.attendanceSyncRun.update({
      where: { id: run.id },
      data: { ok: false, finishedAt: new Date(), error: message.slice(0, 1000), durationMs: Date.now() - started },
    });
    logger.error({ err, days: list }, "attendance history sync failed");
    return { ok: false, daysWritten: 0, error: message };
  }
}

export interface FullSyncResult extends SyncResult {
  history: { ok: boolean; daysWritten: number; error: string | null } | null;
}

/**
 * The scheduled tick and the "Sync now" button: today from the dashboard, then
 * the recent past from the report. Kept apart from runSync, which a page view
 * can trigger — a person opening the page should not cost a report download.
 * The two are independent: a report that fails does not make today stale.
 */
export async function runFullSync(): Promise<FullSyncResult> {
  const live = await runSync();
  if (!live.ok || !isFeatureEnabled("attendance")) return { ...live, history: null };
  return { ...live, history: await runHistorySync() };
}
