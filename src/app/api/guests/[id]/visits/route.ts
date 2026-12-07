/**
 * GET /api/guests/:id/visits — a guest's UHID and past visits, for the lead
 * drawer and their clinical forms.
 */
import { NextRequest } from "next/server";
import { handle, ok, requireSession, ApiError } from "@/lib/api";
import { can, canAny } from "@/lib/rbac";
import { prisma } from "@/lib/prisma";
import { VISIT_INCLUDE, toVisitDTO } from "@/lib/visits";

export const dynamic = "force-dynamic";

export async function GET(_req: NextRequest, { params }: { params: { id: string } }) {
  return handle(async () => {
    const ctx = await requireSession();
    if (!canAny(ctx.roles, ["leads.view", "guests.view", "health.view"])) {
      throw new ApiError("FORBIDDEN", "Not allowed to view guest history", 403);
    }
    const guest = await prisma.guest.findFirst({
      where: { id: params.id, deletedAt: null },
      // Rows a room booking added are left out: this is the guest list's history,
      // and the booking itself is shown among the guest's stays.
      select: {
        uhid: true,
        visitRecords: { where: { NOT: { sourceKey: { startsWith: "stay:" } } }, orderBy: { arrivalDate: "desc" }, include: VISIT_INCLUDE },
      },
    });
    if (!guest) throw new ApiError("NOT_FOUND", "Guest not found", 404);
    const withVisits = can(ctx.roles, "visits.onLead");
    const withDetails = can(ctx.roles, "visits.export");
    return ok({
      uhid: guest.uhid,
      canIssueUhid: !guest.uhid && can(ctx.roles, "uhid.issue"),
      canEditUhid: !!guest.uhid && can(ctx.roles, "uhid.edit"),
      visits: withVisits ? guest.visitRecords.map((v) => toVisitDTO(v, withDetails)) : [],
    });
  });
}
