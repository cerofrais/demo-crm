/**
 * GET /api/calls — paginated call list (admin/manager: all; others: own calls only,
 * except that calls.recording shows every call on a given guest or lead)
 * Query params: direction, status, cursor (ISO startedAt), guestId, enquiryId,
 * tags (comma-separated lead tags) + tagMatch (any|all),
 * from, to (each optional; YYYY-MM-DD means that whole IST day)
 */
import { NextRequest, NextResponse } from "next/server";
import { handle, requireSession, ApiError } from "@/lib/api";
import { can } from "@/lib/rbac";
import { listCalls, getCallsForGuest, getCallsForEnquiry } from "@/lib/calls";
import { callFilterFromParams } from "@/lib/call-filter-params";

export const runtime = "nodejs";

export async function GET(req: NextRequest) {
  return handle(async () => {
    // requireSession (not raw auth) so a revoked/disabled user is rejected here too.
    const ctx = await requireSession();
    if (!can(ctx.roles, "leads.view")) {
      throw new ApiError("FORBIDDEN", "Missing permission: leads.view", 403);
    }

    const sp = req.nextUrl.searchParams;
    const guestId = sp.get("guestId");
    const enquiryId = sp.get("enquiryId");

    // F12: the same own-only scoping the full-list branch applies must also apply
    // to the guest/enquiry branches, or RECEPTION can enumerate anyone's calls.
    const keycloakId = ctx.sub;
    const canSeeAll = can(ctx.roles, "reports.allStaff");
    // On ONE guest or lead, whoever may play any recording sees every call on
    // it — a Doctor never places these calls, so own-only would leave them with
    // nothing to play. The full list below stays on reports.allStaff.
    const canSeeGuestCalls = canSeeAll || can(ctx.roles, "calls.recording");

    if (guestId) {
      return NextResponse.json(
        await getCallsForGuest(guestId, canSeeGuestCalls ? undefined : keycloakId),
      );
    }
    if (enquiryId) {
      return NextResponse.json(
        await getCallsForEnquiry(enquiryId, canSeeGuestCalls ? undefined : keycloakId),
      );
    }

    // Full list. Which calls a person may see, and every filter, are decided in
    // callFilterFromParams — the same place the chart's totals read them.
    const items = await listCalls({
      ...callFilterFromParams(sp, { canSeeAll, keycloakId }),
      cursor: sp.get("cursor") ?? undefined,
    });

    return NextResponse.json(items);
  });
}
