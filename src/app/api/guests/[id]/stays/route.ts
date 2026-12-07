import { NextRequest } from "next/server";
import { handle, ok, requireAnyPermission } from "@/lib/api";
import { isFeatureEnabled } from "@/lib/features";
import { staysForGuest } from "@/lib/stays";

export const dynamic = "force-dynamic";

/**
 * GET /api/guests/:id/stays — the rooms this guest has stayed in or has booked,
 * including stays where they were the second guest in someone else's room.
 * Shown on the lead drawer. Dates and rooms only — no money — so it is open to
 * anyone who can see the lead.
 */
export async function GET(_req: NextRequest, { params }: { params: { id: string } }) {
  return handle(async () => {
    await requireAnyPermission(["leads.view", "rooms.view"]);
    if (!isFeatureEnabled("rooms")) return ok([]);
    return ok(await staysForGuest(params.id));
  });
}
