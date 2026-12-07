import { handle, ok } from "@/lib/api";
import { requireAnalyticsViewer } from "@/lib/analytics/access";
import { loadFilterOptions } from "@/lib/analytics/options";

export const dynamic = "force-dynamic";

export async function GET() {
  return handle(async () => {
    await requireAnalyticsViewer();
    return ok(await loadFilterOptions());
  });
}
