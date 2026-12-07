/** PATCH /api/visits/:id — correct a Visit History row. Needs visits.edit. */
import { NextRequest } from "next/server";
import { handle, ok, requirePermission, ApiError } from "@/lib/api";
import { can } from "@/lib/rbac";
import { patchVisitSchema, updateVisit } from "@/lib/visit-edit";
import { toVisitDTO } from "@/lib/visits";

export const dynamic = "force-dynamic";

export async function PATCH(req: NextRequest, { params }: { params: { id: string } }) {
  return handle(async () => {
    const ctx = await requirePermission("visits.edit");
    if (!can(ctx.roles, "visits.view")) throw new ApiError("FORBIDDEN", "Missing permission: visits.view", 403);
    const patch = patchVisitSchema.parse(await req.json());
    const withDetails = can(ctx.roles, "visits.export");
    const row = await updateVisit(
      params.id,
      patch,
      { sub: ctx.sub, role: ctx.roles[0] ?? "STAFF", name: ctx.name },
      { manageRooms: can(ctx.roles, "rooms.manage"), editDetails: withDetails },
    );
    return ok(toVisitDTO(row, withDetails));
  });
}
