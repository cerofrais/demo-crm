import { NextRequest } from "next/server";
import { handle, ok, requirePermission } from "@/lib/api";
import { can } from "@/lib/rbac";
import { patchStaySchema } from "@/lib/stay-schemas";
import { deleteStay, getBillingSettings, loadStay, toStayDTO, updateStay } from "@/lib/stays";

export const dynamic = "force-dynamic";

export async function GET(_req: NextRequest, { params }: { params: { id: string } }) {
  return handle(async () => {
    await requirePermission("rooms.view");
    const [stay, settings] = await Promise.all([loadStay(params.id), getBillingSettings()]);
    return ok(toStayDTO(stay, settings.gstRatePct));
  });
}

/** PATCH /api/stays/:id — change dates, room, charges, pickup/drop. Client-visible changes bump the revision. */
export async function PATCH(req: NextRequest, { params }: { params: { id: string } }) {
  return handle(async () => {
    const ctx = await requirePermission("rooms.manage");
    const input = patchStaySchema.parse(await req.json());
    const stay = await updateStay(params.id, input, { sub: ctx.sub, role: ctx.roles[0] ?? "STAFF", name: ctx.name });
    const settings = await getBillingSettings();
    return ok(toStayDTO(stay, settings.gstRatePct));
  });
}

/**
 * DELETE /api/stays/:id — remove a stay. A test booking or a mistaken record can
 * be removed by anyone who manages rooms; a stay that was invoiced, paid,
 * emailed or checked in needs an admin (rooms.settings).
 */
export async function DELETE(_req: NextRequest, { params }: { params: { id: string } }) {
  return handle(async () => {
    const ctx = await requirePermission("rooms.manage");
    await deleteStay(params.id, { sub: ctx.sub, role: ctx.roles[0] ?? "STAFF", name: ctx.name }, can(ctx.roles, "rooms.settings"));
    return ok({ deleted: true });
  });
}
