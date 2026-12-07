/**
 * GET /api/calls/stats — what the Calls screen's chart and totals show, for the
 * same filters the list takes (direction, status, tags + tagMatch, from, to,
 * unattended) and the same visibility rules: admin/manager count every rep's
 * calls, anyone else only their own.
 * Extra param: gran = auto | day | week | month — the width of a column.
 */
import { NextRequest, NextResponse } from "next/server";
import { handle, requireSession, ApiError } from "@/lib/api";
import { can } from "@/lib/rbac";
import { callFilterFromParams } from "@/lib/call-filter-params";
import { getCallStats, parseGranularity } from "@/lib/call-stats";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  return handle(async () => {
    const ctx = await requireSession();
    if (!can(ctx.roles, "leads.view")) {
      throw new ApiError("FORBIDDEN", "Missing permission: leads.view", 403);
    }
    const sp = req.nextUrl.searchParams;
    const filter = callFilterFromParams(sp, {
      canSeeAll: can(ctx.roles, "reports.allStaff"),
      keycloakId: ctx.sub,
    });
    return NextResponse.json(await getCallStats(filter, parseGranularity(sp.get("gran"))));
  });
}
