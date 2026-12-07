/**
 * Has this guest actually stayed with us? That is what "Returning guest", the
 * `revisit` tag and the drawer's "Previously visited" banner mean.
 *
 * Guest.isReturning used to be set whenever a new enquiry, form or revived
 * record matched an existing guest by phone or email — so a second lead-ad
 * submission from someone who had never visited showed "Returning guest —
 * health & preference history is on file", with no health record anywhere.
 * It now means one of:
 *  • one of their leads reached Booking Confirmed or Converted, or
 *  • they were bulk-imported from a past-stay list (an `…stay-guests…` batch
 *    tag, e.g. `ind-2026-stay-guests-a-to-f`).
 *
 * Enquiry.isReturningFlag is that answer at the moment the lead was created,
 * so a guest's first booking doesn't turn the lead that booked it into a
 * "revisit".
 */
import { prisma } from "./prisma";
import { isPostBookingStage } from "./rbac";
import { addGuestTag } from "./tags-service";

const VISITED_STAGES = ["booking_confirmed", "converted"] as const;

/**
 * The tag every guest who has CONVERTED at least once carries — a lead of theirs
 * reached Converted (checked in / completed). Narrower than "has visited" above:
 * a confirmed booking that has not happened yet makes someone a returning guest
 * for the next lead, but they have not stayed until a lead converts.
 *
 * Only ever added, never taken off. "At least once" is the point: a lead moved
 * back out of Converted, or later deleted, does not un-stay the guest.
 */
export const STAY_TAG = "stay";

/** A bulk-import batch tag for guests who have stayed before. */
export function isStayGuestTag(tag: string): boolean {
  return /(^|-)stay-guests(-|$)/.test(tag);
}

/**
 * Recompute Guest.isReturning from their leads and tags, and give a guest whose
 * lead has Converted the `stay` tag. Call after a lead's stage moves into or
 * out of Booking Confirmed / Converted.
 */
export async function refreshGuestVisited(guestId: string): Promise<boolean> {
  const guest = await prisma.guest.findUnique({
    where: { id: guestId },
    select: { isReturning: true, tags: true },
  });
  if (!guest) return false;
  const booked = await prisma.enquiry.count({
    where: { guestId, deletedAt: null, stage: { in: [...VISITED_STAGES] } },
  });
  const visited = booked > 0 || guest.tags.some(isStayGuestTag);

  if (!guest.tags.includes(STAY_TAG)) {
    const converted = await prisma.enquiry.count({ where: { guestId, deletedAt: null, stage: "converted" } });
    if (converted > 0) await addGuestTag(guestId, STAY_TAG, "system");
  }

  if (visited !== guest.isReturning) {
    await prisma.guest.update({ where: { id: guestId }, data: { isReturning: visited } });
  }
  return visited;
}

/** Whether a stage change can change the answer above. */
export function affectsVisited(from: string, to: string): boolean {
  return from !== to && (isPostBookingStage(from) || isPostBookingStage(to));
}
