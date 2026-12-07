import type { AttendanceStatus } from "@prisma/client";

/**
 * Turning TeamOffice's status strings into our enum.
 *
 * Their reports spell the same state several ways depending on which report
 * produced it — "P", "Present", "PR" all mean present, and a half day appears
 * as "HF", "H/D" and "½P". Every read in the CRM goes through here so the
 * counts on the dashboard cannot disagree with the per-employee page over a
 * spelling.
 *
 * Anything unrecognised becomes `unknown`, never `absent`. Mapping a code we
 * have not seen to absent would invent absences out of an upstream change —
 * somebody's pay and somebody's disciplinary conversation hang off these
 * numbers, so an unmapped code has to look wrong rather than look like a
 * fact. `rawStatus` keeps the original on the row, which is what to query
 * when `unknown` starts appearing.
 */
const STATUS_BY_CODE: Record<string, AttendanceStatus> = {
  // Present
  p: "present",
  pr: "present",
  present: "present",
  wp: "present", // "worked present" in their periodic report

  // Absent
  a: "absent",
  ab: "absent",
  absent: "absent",

  // Half day
  hf: "half_day",
  hd: "half_day",
  "h/d": "half_day",
  "½p": "half_day",
  halfday: "half_day",
  "half day": "half_day",

  // Weekly off
  wo: "weekly_off",
  w: "weekly_off",
  weeklyoff: "weekly_off",
  "weekly off": "weekly_off",
  wof: "weekly_off",

  // Holiday
  h: "holiday",
  hld: "holiday",
  hol: "holiday",
  holiday: "holiday",

  // Leave
  l: "on_leave",
  lv: "on_leave",
  leave: "on_leave",
  cl: "on_leave", // casual
  sl: "on_leave", // sick
  pl: "on_leave", // privilege
  el: "on_leave", // earned

  // Mis-punch
  mis: "mis_punch",
  mp: "mis_punch",
  mispunch: "mis_punch",
  "mis punch": "mis_punch",
  "¾p": "mis_punch",
};

/** Normalise one upstream status string. Null/blank is `unknown`, not absent —
 *  a missing status means we were told nothing, not that nobody came in. */
export function normalizeStatus(raw: string | null | undefined): AttendanceStatus {
  if (raw == null) return "unknown";
  const key = raw.trim().toLowerCase();
  if (!key) return "unknown";
  return STATUS_BY_CODE[key] ?? "unknown";
}

/**
 * Does this status mean the person was at work?
 *
 * Half days count: they were there. This is the predicate behind the
 * "Present" figure, and it deliberately excludes `unknown` — an unreadable
 * status is not evidence of attendance.
 */
export function isAtWork(status: AttendanceStatus): boolean {
  return status === "present" || status === "half_day" || status === "mis_punch";
}

/**
 * Does this status mean the person OWED a day and did not work it?
 *
 * Only `absent`. A week off, a holiday and approved leave are all days nobody
 * expected them in, and counting those as absence is how an attendance report
 * ends up accusing the whole company every Sunday.
 */
export function isUnplannedAbsence(status: AttendanceStatus): boolean {
  return status === "absent";
}

/** Was this a day the person was expected at work at all? The denominator for
 *  any attendance percentage. */
export function isWorkingDay(status: AttendanceStatus): boolean {
  return status !== "weekly_off" && status !== "holiday" && status !== "unknown";
}

/**
 * Is this a day we were told nothing usable about? No row at all, or a status
 * we could not read. Such people are kept out of every count, percentage and
 * chart — they are listed on their own (the Attendance page's Unknown tab) so
 * the gap is visible without distorting the numbers around it.
 */
export function isUnknownDay(status: AttendanceStatus | null | undefined): boolean {
  return status == null || status === "unknown";
}

/**
 * What a stored day says about a person, given whether they punch at all.
 *
 * TeamOffice calls somebody who never uses the devices absent every day. For a
 * person marked as not punching (AttendanceEmployee.doesNotPunch) a day without
 * a punch is unknown instead; a day they did punch stands as reported. Applied
 * when reading, so what TeamOffice said stays in our tables.
 */
export function statusFor(
  day: { status: AttendanceStatus; inAt: Date | null; outAt: Date | null },
  doesNotPunch: boolean,
): AttendanceStatus {
  return doesNotPunch && !day.inAt && !day.outAt ? "unknown" : day.status;
}

/** Human label for the UI. */
export const STATUS_LABEL: Record<AttendanceStatus, string> = {
  present: "Present",
  absent: "Absent",
  half_day: "Half day",
  weekly_off: "Week off",
  holiday: "Holiday",
  on_leave: "On leave",
  mis_punch: "Mis-punch",
  unknown: "Unknown",
};

/** Tailwind chip classes, matching the CRM's existing tag palette. */
export const STATUS_CLASS: Record<AttendanceStatus, string> = {
  present: "bg-emerald-100 text-emerald-700",
  absent: "bg-rose-100 text-rose-700",
  half_day: "bg-amber-100 text-amber-700",
  weekly_off: "bg-slate-100 text-slate-600",
  holiday: "bg-sky-100 text-sky-700",
  on_leave: "bg-violet-100 text-violet-700",
  mis_punch: "bg-orange-100 text-orange-700",
  unknown: "bg-zinc-100 text-zinc-500",
};

/**
 * "9:42" from 582 minutes. Null stays null — a dash in the UI, not "0:00",
 * which would read as "worked no time" rather than "we were not told".
 */
export function formatMinutes(mins: number | null | undefined): string | null {
  if (mins == null || !Number.isFinite(mins)) return null;
  const sign = mins < 0 ? "-" : "";
  const abs = Math.abs(Math.round(mins));
  return `${sign}${Math.floor(abs / 60)}:${String(abs % 60).padStart(2, "0")}`;
}
