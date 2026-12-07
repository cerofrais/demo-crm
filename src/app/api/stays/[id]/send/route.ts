import { NextRequest } from "next/server";
import { handle, ok, requirePermission } from "@/lib/api";
import { sendStayEmail } from "@/lib/stays";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * POST /api/stays/:id/send — email the client. Always a person pressing a
 * button; nothing else in the app calls this. The first send is the booking
 * confirmation with the invoice; later ones list what changed since.
 */
export async function POST(_req: NextRequest, { params }: { params: { id: string } }) {
  return handle(async () => {
    const ctx = await requirePermission("rooms.manage");
    const sent = await sendStayEmail(params.id, { sub: ctx.sub, role: ctx.roles[0] ?? "STAFF", name: ctx.name });
    return ok(sent);
  });
}
