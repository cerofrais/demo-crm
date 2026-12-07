import { NextRequest } from "next/server";
import { handle, ok, requirePermission } from "@/lib/api";
import { paymentSchema } from "@/lib/stay-schemas";
import { addPayment, getBillingSettings, toStayDTO } from "@/lib/stays";

export const dynamic = "force-dynamic";

/** POST /api/stays/:id/payments — record money received against the stay. */
export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  return handle(async () => {
    const ctx = await requirePermission("rooms.manage");
    const input = paymentSchema.parse(await req.json());
    const stay = await addPayment(params.id, input, { sub: ctx.sub, role: ctx.roles[0] ?? "STAFF", name: ctx.name });
    const settings = await getBillingSettings();
    return ok(toStayDTO(stay, settings.gstRatePct), undefined, 201);
  });
}
