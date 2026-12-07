/**
 * PATCH  /api/whatsapp/autoreplies/:id — edit fields, or flip enabled (the
 *        on/off toggle).
 * DELETE /api/whatsapp/autoreplies/:id — remove it.
 */
import { NextRequest } from "next/server";
import { z } from "zod";
import { handle, ok, requirePermission, ApiError } from "@/lib/api";
import { prisma } from "@/lib/prisma";
import { updateAutoReply, deleteAutoReply } from "@/lib/whatsapp-autoreply";
import { findBroadcastableDocument } from "@/lib/attachment-access";
import { resolveTemplateRule } from "@/lib/whatsapp-autoreply-rule";

export const dynamic = "force-dynamic";

const scheduleMin = z.number().int().min(0).max(1439).nullable();

const patchSchema = z.object({
  triggerWord: z.string().max(200).nullable().optional(),
  replyText: z.string().min(1).max(2000).optional(),
  /** Sent together. Both null turns a template rule back into free text,
   *  which is why they are only acted on when `replyText` comes too — the
   *  on/off toggle PATCHes `enabled` alone and must not disturb them. */
  templateName: z.string().max(512).nullable().optional(),
  templateLanguage: z.string().max(32).nullable().optional(),
  templateParams: z.array(z.string().max(1000)).max(20).optional(),
  templateHeaderDocumentId: z.string().uuid().nullable().optional(),
  enabled: z.boolean().optional(),
  activeFromMin: scheduleMin.optional(),
  activeToMin: scheduleMin.optional(),
  /** null clears the attachment; omitted leaves it alone. */
  attachmentDocumentId: z.string().uuid().nullable().optional(),
});

export async function PATCH(req: NextRequest, { params }: { params: { id: string } }) {
  return handle(async () => {
    const ctx = await requirePermission("whatsapp.manage");
    const input = patchSchema.parse(await req.json());
    if (input.attachmentDocumentId) {
      const doc = await findBroadcastableDocument(input.attachmentDocumentId, ctx.roles);
      if (!doc) throw new ApiError("NOT_FOUND", "That file isn't available to attach", 404);
    }

    // Only an edit of the reply itself touches the template fields. The
    // enabled toggle PATCHes one field on its own, and re-vetting a template
    // against Meta to flip a switch would make the switch fail whenever Meta
    // is slow — or silently blank a rule whose template was since archived.
    if (input.replyText === undefined) return ok(await updateAutoReply(params.id, input));

    const rule = await prisma.autoReply.findUnique({
      where: { id: params.id },
      select: { number: true },
    });
    if (!rule) throw new ApiError("NOT_FOUND", "That auto-reply no longer exists", 404);

    const template = await resolveTemplateRule({
      number: rule.number,
      roles: ctx.roles,
      input,
      fallbackText: input.replyText,
    });

    return ok(
      await updateAutoReply(params.id, { ...input, ...template.fields, replyText: template.replyText }),
    );
  });
}

export async function DELETE(_req: NextRequest, { params }: { params: { id: string } }) {
  return handle(async () => {
    await requirePermission("whatsapp.manage");
    await deleteAutoReply(params.id);
    return ok({ id: params.id });
  });
}
