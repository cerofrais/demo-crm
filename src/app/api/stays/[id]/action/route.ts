import { NextRequest } from "next/server";
import { handle, ok, requirePermission } from "@/lib/api";
import { stayActionSchema } from "@/lib/stay-schemas";
import { cancelStay, checkInStay, checkOutStay, correctStayTimes, getBillingSettings, toStayDTO } from "@/lib/stays";
import { fromIst } from "@/lib/stay-billing";

export const dynamic = "force-dynamic";

/**
 * POST /api/stays/:id/action — check_in (moves the lead to Converted),
 * check_out, correct_times (put right a recorded arrival or departure), or
 * cancel.
 */
export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  return handle(async () => {
    const ctx = await requirePermission("rooms.manage");
    const { action, reason, who, at, times } = stayActionSchema.parse(await req.json());
    const actor = { sub: ctx.sub, role: ctx.roles[0] ?? "STAFF", name: ctx.name };
    const when = at ? fromIst(at.date, at.time) : undefined;
    const stay =
      action === "check_in"
        ? await checkInStay(params.id, actor, { who, at: when })
        : action === "check_out"
          ? await checkOutStay(params.id, actor, { who, at: when })
          : action === "correct_times"
            ? await correctStayTimes(params.id, Object.fromEntries(Object.entries(times ?? {}).map(([k, v]) => [k, fromIst(v.date, v.time)])), actor)
            : await cancelStay(params.id, reason ?? null, actor);
    const settings = await getBillingSettings();
    return ok(toStayDTO(stay, settings.gstRatePct));
  });
}
