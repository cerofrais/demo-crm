import type { EnquiryStage } from "@prisma/client";
import { ApiError } from "./api";
import { HOLD_MESSAGE, STAGES_AFTER_CONSULTATION, heldMove, type ConsultState } from "./consultation-gate";
import { prisma } from "./prisma";

/** The stages a linked lead can be held in. A card parked in Lost/Dead,
 *  Non-Leads or Staff does not hold the others back. */
const HELD_STAGES: EnquiryStage[] = ["new_lead", "contacted", "pricing_shared", "qualified", "rnr", "doctor_consultation"];

/** Refuses a staff move the doctor's decision does not allow yet — this
 *  lead's, or that of a linked lead which would travel with it. */
export async function assertDoctorAllowsMove(
  lead: ConsultState & { id: string; stage: EnquiryStage; linkGroupId: string | null },
  to: EnquiryStage,
): Promise<void> {
  if (lead.stage === to || !STAGES_AFTER_CONSULTATION.includes(to)) return;
  const hold = heldMove(lead, to);
  if (hold) throw new ApiError("DOCTOR_HOLD", HOLD_MESSAGE[hold], 409);
  if (!lead.linkGroupId) return;
  const linked = await prisma.enquiry.findFirst({
    where: {
      linkGroupId: lead.linkGroupId,
      id: { not: lead.id },
      deletedAt: null,
      // Marking the consultation done replaces "needs_phone_consult" with
      // "accepted", so either value here still holds.
      doctorDecision: { in: ["needs_phone_consult", "rejected"] },
      stage: { in: HELD_STAGES },
    },
    select: { guest: { select: { fullName: true } }, doctorDecision: true },
  });
  if (linked) {
    const why = linked.doctorDecision === "rejected" ? "was rejected by the doctor" : "is still waiting for its phone consultation";
    throw new ApiError("DOCTOR_HOLD", `${linked.guest.fullName}'s lead is linked to this one and ${why}.`, 409);
  }
}
