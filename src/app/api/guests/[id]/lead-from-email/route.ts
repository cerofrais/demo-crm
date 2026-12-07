/**
 * POST /api/guests/:id/lead-from-email — open a lead for a guest who has none,
 * from their most recent received email (a screening form first). The Guests
 * directory's "Create lead" action. Same rules as POST /api/messages/:id/create-lead:
 * idempotent, and it opens a card rather than moving one.
 */
import { handle, ok, requireSession, ApiError } from "@/lib/api";
import { canMutateLeads } from "@/lib/rbac";
import { createLeadFromLatestEmail } from "@/lib/lead-from-email";

export const dynamic = "force-dynamic";

export async function POST(_req: Request, { params }: { params: { id: string } }) {
  return handle(async () => {
    const ctx = await requireSession();
    if (!canMutateLeads(ctx.roles)) {
      throw new ApiError("FORBIDDEN", "You cannot open leads", 403);
    }
    const result = await createLeadFromLatestEmail(params.id, {
      sub: ctx.sub,
      name: ctx.name,
      role: ctx.roles[0] ?? "STAFF",
    });
    return ok(result);
  });
}
