/**
 * GET /api/enquiries/link-candidates?q=&exclude= — leads that could be
 * linked to this one.
 *
 * Org-wide on purpose, like /api/enquiries/check-existing: the duplicate
 * worth finding is usually sitting under a different rep, which an
 * ownership-scoped list would never surface.
 */
import { NextRequest } from "next/server";
import { handle, ok, requirePermission } from "@/lib/api";
import { linkCandidates } from "@/lib/lead-links-service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  return handle(async () => {
    await requirePermission("leads.link");
    const q = req.nextUrl.searchParams.get("q") ?? "";
    const exclude = req.nextUrl.searchParams.get("exclude") ?? "";
    return ok(await linkCandidates(q, exclude));
  });
}
