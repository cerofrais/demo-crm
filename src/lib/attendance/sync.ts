import { prisma } from "../prisma";
import { logger } from "../logger";
import { isFeatureEnabled } from "../features";
import { teamOfficeConfig } from "./config";
import { normalizeStatus } from "./status";
import {
  fetchDays,
  fetchEmployees,
  parseClock,
  TeamOfficeNotConfiguredError,
  type RawDay,
  type RawEmployee,
} from "./teamoffice-client";
import { fetchDashboardSnapshot, istDate } from "./portal-client";
import { snapshotToDays, unaccountedFor } from "./snapshot";
import { deactivateLeavers } from "./leavers";

/**
 * Pulling TeamOffice into our own tables.
 *
 * Run hourly by the attendance-sync cron container (see
 * infra/cron/attendance) hitting /api/internal/attendance/tick, and by hand
 * from the Attendance page. Every run — including a failed one — writes an
 * AttendanceSyncRun, because "when did this last work" is the question the
 * staleness banner answers and a failure that leaves no trace makes old data
 * look fine.
 *
 * The sync is an UPSERT over a moving window, never a delete-and-replace.
 * TeamOffice revises a day after the fact (a late-approved manual punch, a
 * shift correction), so re-reading the last `recentDays` days is how those
 * revisions arrive. Replacing wholesale would also mean a half-failed run
 * leaving a hole in the middle of the month.
 */

export interface SyncResult {
  ok: boolean;
  employeesUpserted: number;
  daysUpserted: number;
  error: string | null;
  durationMs: number;
  runId: string;
}

/** Midnight UTC of a date — the grain AttendanceDay.date is stored at. */
export function dayStart(d: Date): Date {
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
}

/**
 * Parse the date string TeamOffice returns.
 *
 * They use dd/MM/yyyy, which Date.parse reads as MM/dd/yyyy on a good day and
 * NaN on a bad one — 13/10/2026 is not a date in American order, so half the
 * month would silently fail to import while the other half imported as the
 * wrong day. Parsed explicitly for that reason. ISO is accepted too because
 * some of their endpoints return it.
 */
export function parseApiDate(raw: string): Date | null {
  const s = raw.trim();
  const dmy = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})/.exec(s);
  if (dmy) {
    const [, d, m, y] = dmy;
    const date = new Date(Date.UTC(+y, +m - 1, +d));
    return Number.isNaN(date.getTime()) ? null : date;
  }
  const iso = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
  if (iso) {
    const [, y, m, d] = iso;
    const date = new Date(Date.UTC(+y, +m - 1, +d));
    return Number.isNaN(date.getTime()) ? null : date;
  }
  return null;
}

/**
 * Combine an attendance date with "HH:MM" into an instant.
 *
 * The clock reading is stored as WALL-CLOCK time written into a UTC field —
 * 08:28 on the 30th is 2026-10-30T08:28:00Z, not 02:58Z. TeamOffice reports
 * what the office clock said and says nothing about a time zone, so there is
 * no true instant to recover; storing the reading as-is and displaying it with
 * UTC getters (toISOString().slice(11, 16)) shows exactly what they showed,
 * on any server in any time zone. Do not format these with toLocaleTimeString
 * or they will be shifted by the viewer's offset.
 */
export function clockToDate(date: Date, clock: string | null): Date | null {
  const mins = parseClock(clock);
  if (mins == null) return null;
  return new Date(date.getTime() + mins * 60_000);
}

/**
 * Write the roster.
 *
 * Departments, designations and companies are upserted first so the employee
 * rows have something to point at. Names are resolved to ids by name because
 * the API returns names where the Excel export returns ids — the lookup
 * tables are keyed on TeamOffice's id, so an unseen name gets the next free
 * one rather than being dropped.
 */
async function upsertEmployees(employees: RawEmployee[]): Promise<number> {
  const deptIds = new Map<string, number>();
  const desgIds = new Map<string, number>();
  const compIds = new Map<string, number>();

  for (const [table, cache] of [
    ["department", deptIds],
    ["designation", desgIds],
    ["company", compIds],
  ] as const) {
    const existing =
      table === "department"
        ? await prisma.attendanceDepartment.findMany({ select: { id: true, name: true } })
        : table === "designation"
          ? await prisma.attendanceDesignation.findMany({ select: { id: true, name: true } })
          : await prisma.attendanceCompany.findMany({ select: { id: true, name: true } });
    for (const row of existing) cache.set(row.name.toLowerCase(), row.id);
  }

  const nextId = (cache: Map<string, number>) =>
    cache.size ? Math.max(...cache.values()) + 1 : 1;

  for (const e of employees) {
    if (e.department && !deptIds.has(e.department.toLowerCase())) {
      const id = nextId(deptIds);
      await prisma.attendanceDepartment.upsert({
        where: { id },
        update: { name: e.department, syncedAt: new Date() },
        create: { id, name: e.department },
      });
      deptIds.set(e.department.toLowerCase(), id);
    }
    if (e.designation && !desgIds.has(e.designation.toLowerCase())) {
      const id = nextId(desgIds);
      await prisma.attendanceDesignation.upsert({
        where: { id },
        update: { name: e.designation, syncedAt: new Date() },
        create: { id, name: e.designation },
      });
      desgIds.set(e.designation.toLowerCase(), id);
    }
    if (e.company && !compIds.has(e.company.toLowerCase())) {
      const id = nextId(compIds);
      await prisma.attendanceCompany.upsert({
        where: { id },
        update: { name: e.company, syncedAt: new Date() },
        create: { id, name: e.company },
      });
      compIds.set(e.company.toLowerCase(), id);
    }
  }

  let count = 0;
  for (const e of employees) {
    // A null means "this source did not say", never "this is now blank". The
    // portal's lists carry a name and a department and nothing else, so a
    // portal sync that wrote nulls would erase the designations and contact
    // details the Excel import loaded the moment it next ran. Only fields the
    // source actually supplied are written.
    const data = {
      name: e.name,
      active: e.active,
      ...(e.department ? { departmentId: deptIds.get(e.department.toLowerCase()) ?? null } : {}),
      ...(e.designation ? { designationId: desgIds.get(e.designation.toLowerCase()) ?? null } : {}),
      ...(e.company ? { companyId: compIds.get(e.company.toLowerCase()) ?? null } : {}),
      ...(e.mobile ? { mobile: e.mobile } : {}),
      ...(e.email ? { email: e.email } : {}),
      ...(Object.keys(e.raw).length ? { raw: e.raw as object } : {}),
      syncedAt: new Date(),
    };
    await prisma.attendanceEmployee.upsert({
      where: { empCode: e.empCode },
      update: data,
      create: { empCode: e.empCode, ...data },
    });
    count++;
  }
  return count;
}

/**
 * Write the days.
 *
 * A day whose employee is not on the roster is SKIPPED rather than creating a
 * placeholder employee: the FK would fail anyway, and inventing a nameless
 * employee from an attendance row produces a roster nobody can reconcile. It
 * is logged, because it means the roster sync and the day sync disagree.
 */
async function upsertDays(days: RawDay[]): Promise<{ upserted: number; skipped: number }> {
  const known = new Set(
    (await prisma.attendanceEmployee.findMany({ select: { empCode: true } })).map((e) => e.empCode),
  );
  let upserted = 0;
  let skipped = 0;

  for (const d of days) {
    if (!known.has(d.empCode)) {
      skipped++;
      continue;
    }
    const date = parseApiDate(d.date);
    if (!date) {
      skipped++;
      continue;
    }
    const data = {
      status: normalizeStatus(d.status),
      inAt: clockToDate(date, d.inTime),
      outAt: clockToDate(date, d.outTime),
      workedMinutes: d.workedMinutes,
      lateMinutes: d.lateMinutes,
      earlyOutMinutes: d.earlyOutMinutes,
      overtimeMinutes: d.overtimeMinutes,
      rawStatus: d.status,
      raw: d.raw as object,
      syncedAt: new Date(),
    };
    await prisma.attendanceDay.upsert({
      where: { empCode_date: { empCode: d.empCode, date } },
      update: data,
      create: { empCode: d.empCode, date, ...data },
    });
    upserted++;
  }
  return { upserted, skipped };
}

/**
 * Read today's lists from the web portal and store them.
 *
 * The portal only ever describes TODAY — its dashboard has no date picker —
 * so history is built by us: each run overwrites today's row for everyone,
 * and yesterday's last write becomes yesterday's record. A day this service
 * was not running for is simply absent from our tables, not guessed at.
 */
async function syncFromPortal(): Promise<{ employeesUpserted: number; daysUpserted: number }> {
  const snapshot = await fetchDashboardSnapshot();
  const date = parseApiDate(snapshot.date)!;
  const days = snapshotToDays(snapshot);

  // Roster first: every day row points at an employee. Active list is the
  // roster; DeActive people are kept (inactive) so a leaver's past days still
  // have a name next to them.
  const roster = new Map<string, RawEmployee>();
  for (const [list, active] of [["active", true], ["deactive", false]] as const) {
    for (const r of snapshot.lists[list]) {
      roster.set(r.empCode, {
        empCode: r.empCode,
        name: r.name,
        active,
        department: r.department,
        designation: null,
        company: null,
        mobile: null,
        email: null,
        raw: {},
      });
    }
  }
  const employeesUpserted = await upsertEmployees([...roster.values()]);

  // Whoever is on neither list any more has been deleted from TeamOffice. Only
  // after a read that is plainly whole: an Active list shorter than its own
  // card, or empty, is a changed page, and acting on it would mark the team
  // as having left.
  if (snapshot.lists.active.length > 0 && snapshot.lists.active.length === snapshot.counts.active) {
    await deactivateLeavers();
  } else {
    logger.warn(
      { listed: snapshot.lists.active.length, card: snapshot.counts.active },
      "attendance sync: Active list incomplete — not checking for people who have left",
    );
  }

  const missing = unaccountedFor(snapshot, days);
  if (missing.length) {
    logger.warn(
      { count: missing.length, sample: missing.slice(0, 5) },
      "attendance sync: active employees on none of the portal lists — left without a row today",
    );
  }

  let daysUpserted = 0;
  for (const d of days) {
    if (!roster.has(d.empCode)) {
      // On a status list but not on the roster: the portal's lists disagree
      // with each other. Skipped for the same reason as the API path.
      continue;
    }
    const data = {
      status: d.status,
      late: d.late,
      inAt: clockToDate(date, d.inTime),
      outAt: clockToDate(date, d.outTime),
      rawStatus: d.rawStatus,
      syncedAt: new Date(),
    };
    await prisma.attendanceDay.upsert({
      where: { empCode_date: { empCode: d.empCode, date } },
      update: data,
      create: { empCode: d.empCode, date, ...data },
    });
    daysUpserted++;
  }
  return { employeesUpserted, daysUpserted };
}

/**
 * One sync. Safe to call concurrently with itself only in the sense that the
 * writes are upserts — two overlapping runs waste work but cannot corrupt a
 * row.
 */
export async function runSync(options?: { days?: number; scope?: string }): Promise<SyncResult> {
  const started = Date.now();
  const days = options?.days ?? teamOfficeConfig.recentDays;
  const to = dayStart(new Date());
  const from = new Date(to.getTime() - (days - 1) * 86_400_000);
  const scope =
    options?.scope ??
    (teamOfficeConfig.transport === "portal"
      ? `portal dashboard ${istDate()}`
      : `days ${from.toISOString().slice(0, 10)}..${to.toISOString().slice(0, 10)}`);

  const run = await prisma.attendanceSyncRun.create({
    data: { transport: teamOfficeConfig.transport, scope },
    select: { id: true },
  });

  try {
    if (!isFeatureEnabled("attendance")) {
      throw new Error("The attendance feature is switched off in config/features.json");
    }
    let employeesUpserted: number;
    let upserted: number;
    if (teamOfficeConfig.transport === "api") {
      const employees = await fetchEmployees();
      employeesUpserted = await upsertEmployees(employees);
      if (employees.length > 0) await deactivateLeavers();
      const rawDays = await fetchDays(from, to);
      const result = await upsertDays(rawDays);
      upserted = result.upserted;
      if (result.skipped > 0) {
        logger.warn({ skipped: result.skipped, scope }, "attendance sync: skipped day rows with no matching employee");
      }
    } else {
      ({ employeesUpserted, daysUpserted: upserted } = await syncFromPortal());
    }
    const durationMs = Date.now() - started;
    await prisma.attendanceSyncRun.update({
      where: { id: run.id },
      data: { ok: true, finishedAt: new Date(), employeesUpserted, daysUpserted: upserted, durationMs },
    });
    logger.info({ employeesUpserted, daysUpserted: upserted, durationMs, scope }, "attendance sync: ok");
    return { ok: true, employeesUpserted, daysUpserted: upserted, error: null, durationMs, runId: run.id };
  } catch (err) {
    const durationMs = Date.now() - started;
    // "Not configured" is a deployment state, not an outage — logged at info
    // so a site running deliberately without API access does not fill its
    // logs with errors every hour.
    const notConfigured = err instanceof TeamOfficeNotConfiguredError;
    const message = err instanceof Error ? err.message : String(err);
    await prisma.attendanceSyncRun.update({
      where: { id: run.id },
      data: { ok: false, finishedAt: new Date(), error: message.slice(0, 1000), durationMs },
    });
    if (notConfigured) logger.info({ scope }, "attendance sync: skipped, no API credentials");
    else logger.error({ err, scope }, "attendance sync: failed");
    return { ok: false, employeesUpserted: 0, daysUpserted: 0, error: message, durationMs, runId: run.id };
  }
}

/** The most recent SUCCESSFUL sync of today's data — what the staleness banner
 *  dates itself from. A run that failed must never make the mirror look
 *  fresh, and neither may a history run (scope "history …"): a report
 *  downloaded this morning says nothing about whether TODAY is current. */
export async function lastSuccessfulSyncAt(): Promise<Date | null> {
  const run = await prisma.attendanceSyncRun.findFirst({
    where: { ok: true, OR: [{ scope: null }, { NOT: { scope: { startsWith: "history" } } }] },
    orderBy: { startedAt: "desc" },
    select: { finishedAt: true, startedAt: true },
  });
  return run?.finishedAt ?? run?.startedAt ?? null;
}

/** The most recent run whatever its outcome, for the admin-facing detail. */
export async function lastSyncRun() {
  return prisma.attendanceSyncRun.findFirst({ orderBy: { startedAt: "desc" } });
}
