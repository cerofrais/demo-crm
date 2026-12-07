import { prisma } from "../prisma";
import { logger } from "../logger";

/**
 * People who have left TeamOffice.
 *
 * Deleting someone there does not mark them "DeActive", it removes them: they
 * simply stop appearing on any list, so no sync ever writes to their row
 * again. Left alone, the row stays active for good. Saroj Gharti was found
 * like that in December 2026 — last seen on 30 October, still on the
 * Attendance page, and written "absent" every night by the history load,
 * which asks about every active person.
 *
 * Every sync that sees someone refreshes their syncedAt, so a person not seen
 * for a while is a person TeamOffice no longer lists. They are marked inactive,
 * which is how a leaver is already kept (their past days keep a name beside
 * them). Someone who comes back is reactivated by the next sync, which writes
 * `active` from whichever list they are on.
 */

/**
 * How long somebody must go unseen before they are treated as gone. Many
 * hourly syncs, so one odd read cannot remove anybody.
 */
export const LEAVER_GRACE_MS = 24 * 3_600_000;

/**
 * The most people one run will deactivate: this share of the active roster, and
 * never fewer than the allowance. More than that at once looks like a broken
 * or partial read of TeamOffice, not twenty resignations, so nobody is touched
 * and it is logged for a person to look at.
 */
export const LEAVER_MAX_SHARE = 0.2;
export const LEAVER_MIN_ALLOWANCE = 5;

export interface ActivePerson {
  empCode: string;
  syncedAt: Date;
}

/**
 * Who to deactivate, from the active roster. `held` is how many were unseen
 * when the run refused to act on them because there were too many.
 */
export function pickLeavers(
  active: ActivePerson[],
  now: Date,
): { leavers: string[]; held: number } {
  const cutoff = now.getTime() - LEAVER_GRACE_MS;
  const unseen = active.filter((p) => p.syncedAt.getTime() < cutoff);
  const allowed = Math.max(LEAVER_MIN_ALLOWANCE, Math.floor(active.length * LEAVER_MAX_SHARE));
  if (unseen.length > allowed) return { leavers: [], held: unseen.length };
  return { leavers: unseen.map((p) => p.empCode), held: 0 };
}

/**
 * Deactivate whoever the last sync did not see. Call it only after a sync that
 * read the whole roster — it relies on everybody still listed having just had
 * their syncedAt refreshed.
 */
export async function deactivateLeavers(now: Date = new Date()): Promise<{ deactivated: string[]; held: number }> {
  const active = await prisma.attendanceEmployee.findMany({
    where: { active: true },
    select: { empCode: true, syncedAt: true },
  });
  const { leavers, held } = pickLeavers(active, now);

  if (held) {
    logger.warn(
      { unseen: held, active: active.length },
      "attendance sync: too many active people unseen at once — left active, this looks like a bad read of TeamOffice",
    );
  }
  if (!leavers.length) return { deactivated: [], held };

  // Re-checked in the write, so somebody a concurrent sync has just seen again
  // is not deactivated on the strength of a list read a moment earlier.
  const result = await prisma.attendanceEmployee.updateMany({
    where: {
      empCode: { in: leavers },
      active: true,
      syncedAt: { lt: new Date(now.getTime() - LEAVER_GRACE_MS) },
    },
    data: { active: false },
  });
  logger.info({ count: result.count, empCodes: leavers }, "attendance sync: people no longer on TeamOffice marked inactive");
  return { deactivated: leavers, held };
}
