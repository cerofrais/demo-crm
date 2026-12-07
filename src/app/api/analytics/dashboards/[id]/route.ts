import { NextRequest } from "next/server";
import { handle, ok } from "@/lib/api";
import { requireAnalyticsEditor } from "@/lib/analytics/access";
import { deleteDashboard, updateDashboard } from "@/lib/analytics/dashboards";
import { updateDashboardSchema } from "@/lib/analytics/schema";

export const dynamic = "force-dynamic";

export async function PATCH(req: NextRequest, { params }: { params: { id: string } }) {
  return handle(async () => {
    const ctx = await requireAnalyticsEditor();
    const input = updateDashboardSchema.parse(await req.json().catch(() => null));
    return ok(await updateDashboard(params.id, input, ctx));
  });
}

export async function DELETE(_req: NextRequest, { params }: { params: { id: string } }) {
  return handle(async () => {
    await requireAnalyticsEditor();
    await deleteDashboard(params.id);
    return ok({ id: params.id });
  });
}
