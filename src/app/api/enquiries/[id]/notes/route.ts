import { NextRequest } from "next/server";
import { handle, ok, requireSession, ApiError } from "@/lib/api";
import { canMutateLeads } from "@/lib/rbac";
import { prisma } from "@/lib/prisma";
import { addNoteSchema } from "@/lib/validation";
import { canViewStageNow } from "@/lib/stage-visibility";
import { raiseRemarkTaskForOwner } from "@/lib/tasks";

export const dynamic = "force-dynamic";

// POST /api/enquiries/:id/notes — append a remark (required for lead updates)
export async function POST(
  req: NextRequest,
  { params }: { params: { id: string } },
) {
  return handle(async () => {
    const ctx = await requireSession();
    const { body, attachmentDocumentId, kind } = addNoteSchema.parse(await req.json());

    const enquiry = await prisma.enquiry.findUnique({ where: { id: params.id } });
    if (!enquiry) throw new ApiError("NOT_FOUND", "Enquiry not found", 404);

    // Anyone who actually works leads can leave a remark or a comment on a
    // lead they can SEE — not just its owner or a manager, and not only on
    // the stages they may edit. A bare read-only leads.view holder
    // (Viewer/Staff) still cannot: canMutateLeads refuses them.
    //
    // Gated on viewing rather than working, because a note is commentary,
    // not a change to the lead — it moves no stage, reassigns nobody and
    // edits no field. Doctor Admin is the role this distinction exists for:
    // it reads the whole board and edits only Doctor Consultation, which
    // left it able to see a lead, see the remark box, type into it, and get
    // a 403 on submit. Admin and Manager are unaffected (they hold
    // leads.manage), and so is everyone else: Sales, Doctor and the
    // read-only roles cannot VIEW the stages they could not work, so
    // nothing new opens to them.
    const allowed =
      canMutateLeads(ctx.roles) && (await canViewStageNow(ctx.roles, enquiry.stage));
    if (!allowed) throw new ApiError("FORBIDDEN", "Cannot add notes to this lead", 403);

    // Same "already uploaded, scoped to this guest" check the WhatsApp/email
    // send routes use for their own attachmentDocumentId — a caller can't
    // attach someone else's document just by guessing its id.
    if (attachmentDocumentId) {
      const doc = await prisma.document.findFirst({
        where: { id: attachmentDocumentId, guestId: enquiry.guestId },
        select: { id: true },
      });
      if (!doc) throw new ApiError("NOT_FOUND", "Attachment not found", 404);
    }

    const note = await prisma.note.create({
      data: {
        enquiryId: params.id,
        authorSub: ctx.sub,
        authorName: ctx.name,
        authorRole: ctx.roles[0] ?? "STAFF",
        body,
        kind,
        attachmentDocumentId,
      },
      include: { attachmentDocument: { select: { id: true, filename: true, mimeType: true, sizeBytes: true } } },
    });
    // An Admin/Manager/Doctor writing on somebody else's lead is giving them
    // work, so it goes into their queue and lights their notification badge
    // — a remark used to sit on the timeline until the owner next happened to
    // open the lead. The author's own remarks on their own lead raise
    // nothing; see lib/tasks.ts for every case that is skipped.
    const raised = await raiseRemarkTaskForOwner({
      enquiry,
      author: { sub: ctx.sub, name: ctx.name, roles: ctx.roles },
      kind,
    });

    await prisma.$transaction([
      prisma.activity.create({
        data: {
          enquiryId: params.id,
          guestId: enquiry.guestId,
          actorSub: ctx.sub,
          actorRole: ctx.roles[0] ?? "STAFF",
          actorName: ctx.name,
          actionType: "note",
          // Says, on the lead's own timeline, that this note raised a task —
          // otherwise the task looks like it appeared from nowhere.
          metadata: { noteId: note.id, kind, ...(raised.taskId ? { taskId: raised.taskId } : {}) },
        },
      }),
      prisma.enquiry.update({
        where: { id: params.id },
        data: {
          lastActivityAt: new Date(),
          // Only ever set, never cleared here: a note of your own on your own
          // lead must not clear a flag something else raised.
          ...(raised.notify ? { needsAttention: true } : {}),
        },
      }),
    ]);

    return ok(
      {
        id: note.id,
        authorName: note.authorName,
        body: note.body,
        kind: note.kind,
        attachment: note.attachmentDocument,
        createdAt: note.createdAt.toISOString(),
        // So the drawer can say the owner was told, rather than leaving the
        // author to guess whether anyone will read it.
        notifiedOwnerName: raised.notify ? (enquiry.assignedToName ?? "the lead owner") : null,
      },
      undefined,
      201,
    );
  });
}
