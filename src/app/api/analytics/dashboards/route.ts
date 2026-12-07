import { NextRequest } from "next/server";
import { handle, ok } from "@/lib/api";
import { canEditAnalytics, requireAnalyticsEditor, requireAnalyticsViewer } from "@/lib/analytics/access";
import { createDashboard, listDashboards } from "@/lib/analytics/dashboards";
import { createDashboardSchema } from "@/lib/analytics/schema";

export const dynamic = "force-dynamic";

export async function GET() {
  return handle(async () => {
    const ctx = await requireAnalyticsViewer();
    return ok(await listDashboards(), { canEdit: canEditAnalytics(ctx.roles) });
  });
}

export async function POST(req: NextRequest) {
  return handle(async () => {
    const ctx = await requireAnalyticsEditor();
    const input = createDashboardSchema.parse(await req.json().catch(() => null));
    return ok(await createDashboard(input, ctx), undefined, 201);
  });
}
