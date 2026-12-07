/**
 * POST /api/internal/attendance/tick — called on the schedule set by
 * config/teamoffice.json (syncEveryMinutes) by the attendance-sync-cron
 * container. Runs one TeamOffice sync: today from the dashboard, then the recent past
 * from the Daily Performance report (see lib/attendance/history.ts).
 *
 * No session: the caller is a container, not a person. Guarded by a shared
 * secret (ATTENDANCE_CRON_SECRET, sent as X-Cron-Secret), and an unset secret
 * refuses everything rather than allowing it — the middleware does not cover
 * /api, so this check is the only gate.
 *
 * When the attendance feature is switched off in config/features.json this
 * answers 200 and does nothing, rather than an error: the cron container keeps
 * ticking regardless, and a flipped flag is a decision, not a failure.
 */
import { NextRequest, NextResponse } from "next/server";
import crypto from "node:crypto";
import { logger } from "@/lib/logger";
import { isFeatureEnabled } from "@/lib/features";
import { runFullSync } from "@/lib/attendance/history";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

function secretMatches(given: string | null): boolean {
  const expected = process.env.ATTENDANCE_CRON_SECRET ?? "";
  if (!expected || !given) return false;
  const a = crypto.createHash("sha256").update(given).digest();
  const b = crypto.createHash("sha256").update(expected).digest();
  return crypto.timingSafeEqual(a, b);
}

export async function POST(req: NextRequest) {
  if (!process.env.ATTENDANCE_CRON_SECRET) {
    return NextResponse.json({ error: { code: "NOT_CONFIGURED", message: "ATTENDANCE_CRON_SECRET is not set" } }, { status: 503 });
  }
  if (!secretMatches(req.headers.get("x-cron-secret"))) {
    return NextResponse.json({ error: { code: "FORBIDDEN", message: "Bad cron secret" } }, { status: 403 });
  }
  if (!isFeatureEnabled("attendance")) {
    return NextResponse.json({ data: { ran: false, reason: "attendance feature is off in config/features.json" } });
  }
  try {
    const r = await runFullSync();
    const body = {
      ran: true,
      ok: r.ok,
      employeesUpserted: r.employeesUpserted,
      daysUpserted: r.daysUpserted,
      durationMs: r.durationMs,
      error: r.error,
      history: r.history,
    };
    logger.info(body, "attendance tick");
    return NextResponse.json({ data: body });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Attendance sync failed";
    logger.error({ err }, "attendance tick failed");
    return NextResponse.json({ error: { code: "SYNC_FAILED", message } }, { status: 500 });
  }
}
