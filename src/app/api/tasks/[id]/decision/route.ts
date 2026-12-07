import { NextRequest } from "next/server";
import { z } from "zod";
import { handle, ok, requirePermission, ApiError } from "@/lib/api";
import { prisma } from "@/lib/prisma";
import { deleteTasksForEnquiry } from "@/lib/tasks";
import { linkedSiblings } from "@/lib/lead-links-service";

export const dynamic = "force-dynamic";

const patchSchema = z.object({ approved: z.boolean(), reason: z.string().max(500).optional() });

/**
 * PATCH /api/tasks/:id/decision — approve or deny a Lost/Dead request.
 * Admin/Manager only (leads.manage) — including the same person who
 * requested it, if they hold that permission themselves; there's no
 * self-approval block. Approving is what actually moves the lead to "lost"
 * (stamping Enquiry.lostAt, which the auto-delete sweep counts
 * LeadDeletionSettings.autoDeleteDays from) and clears its other open tasks.
 * Denying just marks the request decided; the lead's stage is untouched.
 * Either way the task leaves the open queue for every Admin/Manager at once.
 */
export async function PATCH(
  req: NextRequest,
  { params }: { params: { id: string } },
) {
  return handle(async () => {
    const ctx = await requirePermission("leads.manage");
    const task = await prisma.task.findUnique({
      where: { id: params.id },
      include: { enquiry: { select: { guestId: true, stage: true } } },
    });
    if (!task) throw new ApiError("NOT_FOUND", "Task not found", 404);
    if (task.kind !== "deletion_approval") {
      throw new ApiError("BAD_REQUEST", "Not a Lost/Dead request", 400);
    }
    if (task.status !== "open") {
      throw new ApiError("BAD_REQUEST", "This request has already been decided", 400);
    }

    const { approved, reason } = patchSchema.parse(await req.json());

    await prisma.task.update({
      where: { id: task.id },
      data: { status: "done", approved },
    });

    if (approved) {
      const actor = { sub: ctx.sub, role: ctx.roles[0] ?? "STAFF", name: ctx.name };

      // The approved lead, then everything linked to it. Linked leads are
      // the same person reached on two numbers, so losing one and leaving
      // the other being worked is the pipeline disagreeing with itself about
      // whether this guest is still a prospect.
      //
      // Done here rather than through applyStageTransition because this path
      // does more than move a stage: it stamps lostAt (which starts the
      // auto-delete clock) and clears the lead's tasks. A sibling has to get
      // the same treatment, not a stage column write that leaves its
      // follow-up calls still scheduled against a dead lead.
      const siblings = await linkedSiblings(task.enquiryId);
      const toLose = [
        { id: task.enquiryId, guestId: task.enquiry.guestId, stage: task.enquiry.stage, viaLink: false },
        ...siblings.map((s) => ({ ...s, viaLink: true })),
      ];

      for (const lead of toLose) {
        if (lead.stage === "lost") continue;
        await prisma.enquiry.update({
          where: { id: lead.id },
          data: { stage: "lost", lostAt: new Date(), lastActivityAt: new Date() },
        });
        await deleteTasksForEnquiry(lead.id);
        await prisma.activity.create({
          data: {
            enquiryId: lead.id,
            guestId: lead.guestId,
            actorSub: actor.sub,
            actorRole: actor.role,
            actorName: actor.name,
            actionType: "stage_change",
            // `viaLink` is what tells a reader why a lead nobody requested
            // went Lost — without it the timeline reads as a decision made
            // on a lead that was never asked about.
            metadata: { from: lead.stage, to: "lost", ...(lead.viaLink ? { viaLink: true } : {}) },
          },
        });
      }

      // A sibling with its own pending Lost/Dead request has now been
      // decided by this one. Left open it would show a "request pending"
      // badge on a lead that is already Lost, and sit in the All-staff task
      // list waiting for a decision that has been made.
      if (siblings.length) {
        await prisma.task.updateMany({
          where: {
            enquiryId: { in: siblings.map((s) => s.id) },
            kind: "deletion_approval",
            status: "open",
          },
          data: { status: "done", approved: true },
        });
      }
    }

    await prisma.activity.create({
      data: {
        enquiryId: task.enquiryId,
        guestId: task.enquiry.guestId,
        actorSub: ctx.sub,
        actorRole: ctx.roles[0] ?? "STAFF",
        actorName: ctx.name,
        actionType: "deletion_decision",
        metadata: { approved, reason: reason ?? null },
      },
    });

    return ok({ id: task.id, status: "done", approved });
  });
}
