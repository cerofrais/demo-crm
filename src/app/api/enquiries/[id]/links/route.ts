/**
 * GET    /api/enquiries/:id/links — the leads this one is linked to.
 * POST   /api/enquiries/:id/links — link it to others, optionally putting
 *        the whole set under one owner.
 * DELETE /api/enquiries/:id/links — take this lead out of its set.
 *
 * Gated on leads.link, which Admin, Manager, Doctor and Doctor Admin hold by
 * default. Reading is on the same permission rather than a looser one: the
 * set is org-wide by nature, so it can show a rep a lead they would not
 * otherwise be able to open.
 */
import { NextRequest } from "next/server";
import { z } from "zod";
import { ApiError, handle, ok, requirePermission } from "@/lib/api";
import { LeadLinkError, linkLeads, linkedLeads, unlinkLead } from "@/lib/lead-links-service";
import { MAX_LINKED_LEADS } from "@/lib/lead-links";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const postSchema = z.object({
  withIds: z.array(z.string().uuid()).min(1).max(MAX_LINKED_LEADS),
  /** Omitted = keep owners as they are. Null = leave the set unassigned. */
  assignToSub: z.string().nullish(),
});

export async function GET(_req: NextRequest, { params }: { params: { id: string } }) {
  return handle(async () => {
    await requirePermission("leads.link");
    return ok(await linkedLeads(params.id));
  });
}

export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  return handle(async () => {
    const ctx = await requirePermission("leads.link");
    const body = await req.json();
    const input = postSchema.parse(body);
    try {
      return ok(
        await linkLeads({
          enquiryId: params.id,
          withIds: input.withIds,
          // `undefined` and `null` mean different things here, so the key's
          // presence is what decides — not its truthiness.
          ...("assignToSub" in body ? { assignToSub: input.assignToSub ?? null } : {}),
          actor: { sub: ctx.sub, name: ctx.name, role: ctx.roles[0] ?? "STAFF" },
        }),
      );
    } catch (err) {
      if (err instanceof LeadLinkError) throw new ApiError("VALIDATION_ERROR", err.message, 400);
      throw err;
    }
  });
}

export async function DELETE(_req: NextRequest, { params }: { params: { id: string } }) {
  return handle(async () => {
    const ctx = await requirePermission("leads.link");
    try {
      await unlinkLead(params.id, { sub: ctx.sub, name: ctx.name, role: ctx.roles[0] ?? "STAFF" });
      return ok({ unlinked: true });
    } catch (err) {
      if (err instanceof LeadLinkError) throw new ApiError("VALIDATION_ERROR", err.message, 400);
      throw err;
    }
  });
}
