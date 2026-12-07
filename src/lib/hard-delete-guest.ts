/**
 * What a hard delete leaves on the Guest row.
 *
 * A hard delete wipes a guest's engagement history — messages, calls,
 * documents, activity, AI decisions — and keeps only the Guest row, so the
 * number can come back as a genuinely clean new lead. But the Guest row also
 * carries state DERIVED from that history, and it used to survive:
 *
 *  • tags — above all the `wa:` line tags, which record which of our numbers
 *    the guest has talked on. A lead hard-deleted and then messaged from the
 *    60 line came back tagged 60 AND 61: the 61 tag described an August
 *    broadcast whose messages the delete had just removed.
 *  • isReturning — the new lead was logged as a returning guest.
 *  • the AI return score / next-programme insight, scored from that history.
 *
 * What stays: identity and consent (the reason the row is kept), and a block.
 * Blocking is a safety decision about the person, not their history — the
 * inbound webhook refuses a blocked number before any lead exists, and a
 * delete must not quietly lift that.
 */
import type { Prisma } from "@prisma/client";

/**
 * What the lead drawer's hard delete confirmation says is destroyed. One entry
 * per table that DELETE /api/enquiries/:id?mode=hard empties for the GUEST —
 * every lead of theirs, not only the one being deleted. The dialog once
 * promised calls, messages and documents would stay long after the route had
 * started deleting them, so hard-delete-promise.test.ts holds the two together.
 */
export const LEAD_HARD_DELETE_DESTROYS = {
  message: "WhatsApp and email messages",
  call: "Calls, with their transcripts and links to recordings",
  document: "Documents and file attachments",
  activity: "Activity history",
  aiDecision: "AI analysis records",
} as const;

/**
 * The activity rows that say who destroyed a lead: lead_hard_deleted from the
 * lead drawer, lead_purged from the Deleted Leads archive. Both are keyed to
 * the guest with no enquiryId. The drawer's hard delete wipes activity for the
 * whole guest, so it has to step around these, or deleting a guest's next lead
 * would erase the record of the last. Deleting the GUEST still takes them.
 */
export const LEAD_DELETION_RECORDS = ["lead_hard_deleted", "lead_purged"];

export function guestResetAfterHardDelete(guest: {
  isBlocked: boolean;
}): Prisma.GuestUpdateInput {
  return {
    tags: guest.isBlocked ? ["blocked"] : [],
    aiReturnScore: null,
    aiReturnReason: null,
    aiNextProgram: null,
    aiInsightAt: null,
    // isReturning is NOT set here: the guest may still have another lead
    // that reached Booking Confirmed. The route recomputes it from what
    // remains, with refreshGuestVisited, once the delete has run.
  };
}
