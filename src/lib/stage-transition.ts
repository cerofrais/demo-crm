/**
 * Everything that must happen when a lead changes stage, in one place.
 *
 * There are two ways to move a lead: drag it on the board, or change the stage
 * in the drawer's edit form. They went through different routes and did
 * different things — the board raised the RNR follow-up calls, opened the
 * payment chase and logged a `stage_change`; the edit form raised none of
 * them and logged the move as one line inside a `contact_update`.
 *
 * The cost was real: five leads sitting in RNR with no follow-up calls at all,
 * four of them the manager's, who reported exactly that. They were moved from
 * the drawer. Nothing was broken on screen, so nothing looked wrong — the
 * calls simply never existed.
 *
 * So both routes now call this. A stage move means the same thing however it
 * was made.
 */
import type { EnquiryStage } from "@prisma/client";
import { prisma } from "./prisma";
import {
  closeStageReminders,
  createDoctorReviewTask,
  createFollowUpTasks,
  createPaymentPendingTask,
} from "./tasks";

export interface StageTransition {
  enquiryId: string;
  guestId: string;
  guestName: string;
  from: EnquiryStage;
  to: EnquiryStage;
  /** The lead's owner AFTER the move — who the new tasks belong to. */
  assignedToSub: string | null;
  /** Set when the lead carries a referral code, to count a redemption once. */
  referralCodeId?: string | null;
  /** Set when this lead is linked to others — they move with it. */
  linkGroupId?: string | null;
  actor: { sub: string; role: string; name: string };
}

/**
 * The move itself, for ONE lead. Never propagates — see
 * applyStageTransition, which is what callers use.
 */
async function applyToOneLead(t: StageTransition): Promise<void> {
  if (t.from === t.to) return;

  await prisma.activity.create({
    data: {
      enquiryId: t.enquiryId,
      guestId: t.guestId,
      actorSub: t.actor.sub,
      actorRole: t.actor.role,
      actorName: t.actor.name,
      actionType: "stage_change",
      metadata: { from: t.from, to: t.to },
    },
  });

  // Entering RNR kicks off the 6-2-1 follow-up reminders for the owner.
  if (t.to === "rnr") {
    await createFollowUpTasks(t.enquiryId, t.assignedToSub ?? t.actor.sub);
  }

  // Entering Doctor Consultation opens a review task any doctor can pick up.
  if (t.to === "doctor_consultation") {
    await createDoctorReviewTask(t.enquiryId, t.guestName, t.actor.sub);
  }

  // A lead waiting on money gets a standing chase for its owner.
  if (t.to === "payment_received") {
    await createPaymentPendingTask(t.enquiryId, t.guestName, t.assignedToSub, t.actor.sub);
  }

  // And every reminder the lead has outgrown goes with the move: the chase
  // once it is out of Payment Pending, the 6-2-1 calls once it is out of RNR.
  //
  // Keyed on where the lead ENDS UP, not on which stage it just left. The
  // difference matters because a reminder can outlive the move that should
  // have closed it: Rohini Ravi's lead was taken out of Payment Pending from
  // the drawer on 7 Oct, hours before the fix above made that route raise
  // transitions at all, so the chase survived. Asking "which stage is this
  // lead in now?" means the next move of any kind clears it; asking "did it
  // just leave payment?" could never be true again, and stranded it for good.
  await closeStageReminders(t.enquiryId, t.to);

  // Referral redemption: counted once, when the lead is first booked (§6.5).
  if (t.to === "booking_confirmed" && t.referralCodeId) {
    await prisma.referralCode.update({
      where: { id: t.referralCodeId },
      data: { redemptionCount: { increment: 1 } },
    });
  }
}

/**
 * A stage move, carried to every lead linked to this one.
 *
 * Linked leads are the same person reached on two numbers, so leaving one
 * behind in Qualified while the other is booked is not a smaller version of
 * the move — it is the pipeline disagreeing with itself about one guest, and
 * whichever lead the next person opens decides what they believe.
 *
 * Each sibling gets the full treatment, not just a stage column write: its
 * own stage_change row (so its timeline reads as what happened to IT), its
 * own tasks raised and its own stale reminders closed. The alternative —
 * updating the column quietly — would move a lead into RNR with no follow-up
 * calls, which is the exact bug lib/stage-transition exists to have fixed.
 *
 * Propagation is one level deep by construction: siblings go through
 * applyToOneLead, never back through here, so a group cannot ping-pong.
 * Siblings ALREADY in the destination stage are skipped — applyToOneLead's
 * own from === to guard would stop them anyway, and skipping keeps the
 * activity log free of moves that did not happen.
 */
export async function applyStageTransition(t: StageTransition): Promise<void> {
  await applyToOneLead(t);
  if (t.from === t.to) return;

  const linkGroupId = t.linkGroupId ?? null;
  if (!linkGroupId) return;

  const siblings = await prisma.enquiry.findMany({
    where: {
      linkGroupId,
      id: { not: t.enquiryId },
      deletedAt: null,
      stage: { not: t.to },
    },
    select: {
      id: true,
      guestId: true,
      stage: true,
      assignedToSub: true,
      referralCodeId: true,
      guest: { select: { fullName: true } },
    },
  });
  if (!siblings.length) return;

  for (const s of siblings) {
    // The column write that the primary lead's own route already did for it.
    await prisma.enquiry.update({
      where: { id: s.id },
      data: { stage: t.to, lastActivityAt: new Date() },
    });
    await applyToOneLead({
      enquiryId: s.id,
      guestId: s.guestId,
      guestName: s.guest.fullName,
      from: s.stage,
      to: t.to,
      assignedToSub: s.assignedToSub,
      referralCodeId: s.referralCodeId,
      actor: t.actor,
      linkGroupId,
    });
  }
}
