import { NextRequest } from "next/server";
import { handle, ok, requirePermission } from "@/lib/api";
import { requireAttendanceEnabled } from "@/lib/attendance/guard";
import { getAttendanceView } from "@/lib/attendance/service";

export const dynamic = "force-dynamic";

// GET /api/attendance?date=yyyy-mm-dd&department=<id>
// Today's date reads live from TeamOffice and falls back to our own tables;
// any other date is always from our tables. `source` says which.
export async function GET(req: NextRequest) {
  return handle(async () => {
    requireAttendanceEnabled();
    await requirePermission("reports.allStaff");
    const sp = req.nextUrl.searchParams;
    const dept = Number(sp.get("department"));
    const view = await getAttendanceView({
      date: sp.get("date") ?? undefined,
      departmentId: Number.isInteger(dept) && dept > 0 ? dept : null,
    });
    return ok(view);
  });
}
