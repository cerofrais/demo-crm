import { handle, ok, requirePermission } from "@/lib/api";
import { requireAttendanceEnabled } from "@/lib/attendance/guard";
import { lastSyncRun } from "@/lib/attendance/sync";
import { runFullSync } from "@/lib/attendance/history";
import { checkConnection } from "@/lib/attendance/teamoffice-client";
import { teamOfficeConfig } from "@/lib/attendance/config";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

// GET  — the last sync run, whatever its outcome, for the status line
// POST — sync now. leads.manage (Admin/Manager): it signs in to TeamOffice and
//        rewrites today's rows, which is more than reading them.
export async function GET() {
  return handle(async () => {
    requireAttendanceEnabled();
    await requirePermission("reports.allStaff");
    const run = await lastSyncRun();
    return ok({
      transport: teamOfficeConfig.transport,
      syncEveryMinutes: teamOfficeConfig.syncEveryMinutes,
      lastRun: run
        ? { startedAt: run.startedAt, ok: run.ok, error: run.error, daysUpserted: run.daysUpserted, durationMs: run.durationMs }
        : null,
    });
  });
}

export async function POST() {
  return handle(async () => {
    requireAttendanceEnabled();
    await requirePermission("leads.manage");
    const result = await runFullSync();
    // A failed sync is a normal answer, not a server fault: the caller needs
    // the reason, and a 500 would hide it behind a generic error.
    return ok({ ...result, connection: result.ok ? null : await checkConnection() });
  });
}
