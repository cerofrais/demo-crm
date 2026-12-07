import type { AttendanceStatus } from "@prisma/client";
import type { DashboardSnapshot, PortalRow } from "./portal-client";

/**
 * Turning the dashboard's eight lists into one row per employee.
 *
 * The portal never says "Prajith was present on the 30th" in one place. It
 * says which people are on the Present list, which are on the Late list (a
 * SUBSET of Present — someone late is also present), which are Absent, and so
 * on. This is where those overlapping lists become a single status per
 * person, and the precedence below is the whole of the logic.
 */
export interface SnapshotDay {
  empCode: string;
  name: string;
  department: string | null;
  status: AttendanceStatus;
  late: boolean;
  inTime: string | null;
  outTime: string | null;
  /** Which portal list put them here — kept as rawStatus so an odd result can
   *  be traced back to the page it came from. */
  rawStatus: string;
}

/**
 * Status precedence, highest first. A person on two lists gets the first
 * match, which matters in three real cases:
 *   • Late is not a status. Somebody on Present AND Late is present, with a
 *     late flag — and the Present row is the one carrying their in/out times.
 *   • Leave and Week Off beat Absent. If the portal ever lists the same
 *     person under both, counting them absent would accuse somebody of
 *     skipping a day they were entitled to.
 *   • Present beats Week Off — for somebody who PUNCHED. Somebody who came in
 *     on their day off is at work, and the portal's own Present count includes
 *     them. But the portal's Present list also carries everybody on their week
 *     off with no punch at all (on 7 December 2026 its Present list was
 *     exactly its three Week Off names, every time "--:--"), and a person who
 *     never came in is not at work. A Present row with no in and no out, for
 *     someone on the Week Off list, is a week off.
 */
const PRECEDENCE: Array<[keyof DashboardSnapshot["lists"], AttendanceStatus]> = [
  ["leave", "on_leave"],
  ["present", "present"],
  ["weekOff", "weekly_off"],
  ["absent", "absent"],
];

export function snapshotToDays(snapshot: DashboardSnapshot): SnapshotDay[] {
  const late = new Set(snapshot.lists.late.map((r) => r.empCode));
  const weekOff = new Set(snapshot.lists.weekOff.map((r) => r.empCode));
  const seen = new Map<string, SnapshotDay>();

  const add = (row: PortalRow, status: AttendanceStatus, list: string) => {
    if (seen.has(row.empCode)) return; // first (highest-precedence) list wins
    seen.set(row.empCode, {
      empCode: row.empCode,
      name: row.name,
      department: row.department,
      status,
      late: late.has(row.empCode),
      inTime: row.inTime,
      outTime: row.outTime,
      rawStatus: list,
    });
  };

  for (const [list, status] of PRECEDENCE) {
    for (const row of snapshot.lists[list]) {
      // On the Present list only because they are on their week off.
      if (list === "present" && weekOff.has(row.empCode) && !row.inTime && !row.outTime) continue;
      add(row, status, list);
    }
  }

  // Somebody punched in but is on neither Present nor any other list, which is
  // what the portal does mid-way through recalculating the day: their Late
  // row exists, their Present row does not yet. They are at work.
  for (const row of snapshot.lists.late) {
    if (!seen.has(row.empCode)) add(row, "present", "late");
  }

  return [...seen.values()];
}

/**
 * Anyone on the roster who made it onto no list at all. Not stored as a day —
 * we were told nothing about them, and nothing is not "absent" — but returned
 * so the sync can log how many there were, because a large number means the
 * portal's lists and its roster have drifted apart.
 */
export function unaccountedFor(snapshot: DashboardSnapshot, days: SnapshotDay[]): string[] {
  const covered = new Set(days.map((d) => d.empCode));
  return snapshot.lists.active.map((r) => r.empCode).filter((c) => !covered.has(c));
}
