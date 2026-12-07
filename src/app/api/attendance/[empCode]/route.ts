import { NextRequest } from "next/server";
import { ApiError, handle, ok, requirePermission } from "@/lib/api";
import { requireAttendanceEnabled } from "@/lib/attendance/guard";
import { getEmployeeMonth } from "@/lib/attendance/service";

export const dynamic = "force-dynamic";

// GET /api/attendance/0042?month=yyyy-mm — one person's month, from our tables
export async function GET(req: NextRequest, { params }: { params: { empCode: string } }) {
  return handle(async () => {
    requireAttendanceEnabled();
    await requirePermission("reports.allStaff");
    const view = await getEmployeeMonth(params.empCode, req.nextUrl.searchParams.get("month") ?? undefined);
    if (!view.employee) throw new ApiError("NOT_FOUND", "No such employee", 404);
    return ok(view);
  });
}
