/**
 * POST /api/messages/:id/create-lead — open a lead from a received email.
 *
 * For the email that never became a card (a screening form filed without a lead,
 * a guest nobody opened one for). Idempotent: an email already on a live lead
 * returns that lead and creates nothing. Anyone who works leads may use it
 * (Admin, Manager, Reception, Sales, Doctor-on-their-column) — it opens a card,
 * it does not move or reassign one.
 */
import { handle, ok, requireSession, ApiError } from "@/lib/api";
import { canMutateLeads } from "@/lib/rbac";
import { createLeadFromEmail } from "@/lib/lead-from-email";

export const dynamic = "force-dynamic";

export async function POST(_req: Request, { params }: { params: { id: string } }) {
  return handle(async () => {
    const ctx = await requireSession();
    if (!canMutateLeads(ctx.roles)) {
      throw new ApiError("FORBIDDEN", "You cannot open leads", 403);
    }
    const result = await createLeadFromEmail(params.id, {
      sub: ctx.sub,
      name: ctx.name,
      role: ctx.roles[0] ?? "STAFF",
    });
    return ok(result);
  });
}
