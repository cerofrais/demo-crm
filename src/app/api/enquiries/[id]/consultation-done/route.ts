import { NextRequest } from "next/server";
import { handle, ok, requirePermission, ApiError } from "@/lib/api";
import { awaitingPhoneConsult } from "@/lib/consultation-gate";
import { prisma } from "@/lib/prisma";
import { withRnrProgress, withLostRequestPending, withOpenTasks } from "@/lib/tasks";
import { toEnquiryDTO, withCurrentAssigneeName } from "@/lib/enquiries";

export const dynamic = "force-dynamic";

// POST /api/enquiries/:id/consultation-done — the doctor has held the phone
// consultation they asked for. That accepts the lead, so it can move on; a
// doctor rejecting it after the call uses Lost/Dead instead (consultation-gate).
export async function POST(
  _req: NextRequest,
  { params }: { params: { id: string } },
) {
  return handle(async () => {
    const ctx = await requirePermission("leads.consultationDone");
    const current = await prisma.enquiry.findUnique({ where: { id: params.id } });
    if (!current || current.deletedAt) throw new ApiError("NOT_FOUND", "Enquiry not found", 404);
    if (current.stage !== "doctor_consultation") {
      throw new ApiError("BAD_REQUEST", "Lead is not in Doctor Consultation", 400);
    }
    if (!awaitingPhoneConsult(current)) {
      throw new ApiError("BAD_REQUEST", "This lead is not waiting for a phone consultation", 400);
    }

    const now = new Date();
    const updated = await prisma.enquiry.update({
      where: { id: params.id },
      data: {
        consultationDoneAt: now,
        consultationDoneBySub: ctx.sub,
        doctorDecision: "accepted",
        doctorDecisionAt: now,
        doctorDecisionBySub: ctx.sub,
        lastActivityAt: now,
      },
      include: { guest: true },
    });

    await prisma.activity.create({
      data: {
        enquiryId: updated.id,
        guestId: updated.guest.id,
        actorSub: ctx.sub,
        actorRole: ctx.roles[0] ?? "STAFF",
        actorName: ctx.name,
        actionType: "consultation_done",
        metadata: {},
      },
    });

    return ok(await withOpenTasks(await withLostRequestPending(await withRnrProgress(await withCurrentAssigneeName(toEnquiryDTO(updated))))));
  });
}
