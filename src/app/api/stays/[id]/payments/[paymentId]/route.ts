import { NextRequest } from "next/server";
import { handle, ok, requirePermission } from "@/lib/api";
import { getBillingSettings, removePayment, toStayDTO } from "@/lib/stays";

export const dynamic = "force-dynamic";

export async function DELETE(_req: NextRequest, { params }: { params: { id: string; paymentId: string } }) {
  return handle(async () => {
    const ctx = await requirePermission("rooms.manage");
    const stay = await removePayment(params.id, params.paymentId, { sub: ctx.sub, role: ctx.roles[0] ?? "STAFF", name: ctx.name });
    const settings = await getBillingSettings();
    return ok(toStayDTO(stay, settings.gstRatePct));
  });
}
