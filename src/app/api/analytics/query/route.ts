import { NextRequest } from "next/server";
import { ApiError, handle, ok } from "@/lib/api";
import { requireAnalyticsViewer } from "@/lib/analytics/access";
import { runWidget } from "@/lib/analytics/run";
import { queryRequestSchema } from "@/lib/analytics/schema";

export const dynamic = "force-dynamic";

/**
 * Answer one widget. A POST because the question is a document, not because
 * it changes anything — it runs in a read-only transaction. Viewers may ask
 * any question the schema can express, which is the same as looking at a
 * dashboard somebody else built.
 */
export async function POST(req: NextRequest) {
  return handle(async () => {
    await requireAnalyticsViewer();
    const { widget, full } = queryRequestSchema.parse(await req.json().catch(() => null));
    try {
      return ok(await runWidget(widget, { full }));
    } catch (err) {
      if (err instanceof Error && err.message.includes("statement timeout")) {
        throw new ApiError("TIMEOUT", "That took too long to work out. Try a shorter date range.", 503);
      }
      throw err;
    }
  });
}
