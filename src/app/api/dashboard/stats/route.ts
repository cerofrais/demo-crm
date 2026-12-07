import { handle, ok, requireSession, ApiError } from "@/lib/api";
import { can } from "@/lib/rbac";
import { prisma } from "@/lib/prisma";
import { leadSourceKey } from "@/lib/lead-source";
import type { EnquiryStage } from "@prisma/client";

export const dynamic = "force-dynamic";

const DAY_MS = 24 * 60 * 60 * 1000;

/** Numbers for the leads created between `start` and `end`. */
async function statsBetween(start: Date, end: Date) {
  const where = { deletedAt: null, createdAt: { gte: start, lte: end } };

  const [total, byStage, bySource, revenueAgg] = await Promise.all([
    prisma.enquiry.count({ where }),
    prisma.enquiry.groupBy({ by: ["stage"], _count: true, where }),
    prisma.enquiry.groupBy({ by: ["source", "websiteForm"], _count: true, where }),
    // Grouped by currency, never summed across it — adding dollars to rupees
    // produces one confident, wrong number.
    prisma.enquiry.groupBy({
      by: ["currency"],
      _sum: { quotedPriceINR: true },
      where: { ...where, stage: { in: ["booking_confirmed", "converted"] } },
    }),
  ]);

  const stageCount = (s: EnquiryStage) =>
    byStage.find((b) => b.stage === s)?._count ?? 0;

  return {
    total,
    won: stageCount("booking_confirmed") + stageCount("converted"),
    lost: stageCount("lost"),
    byStage: byStage.map((b) => ({ stage: b.stage, count: b._count })),
    // A website lead counts under the form it came from.
    bySource: bySource.map((b) => ({ source: leadSourceKey(b), count: b._count })),
    revenueByCurrency: revenueAgg.map((r) => ({
      currency: r.currency,
      total: r._sum.quotedPriceINR ?? 0,
    })),
  };
}

/**
 * Dashboard numbers for the last 7 and the last 30 days. Both are returned
 * together and end at the same instant, so the 7-day figures are always a
 * part of the 30-day ones.
 */
export async function GET() {
  return handle(async () => {
    const ctx = await requireSession();
    if (!can(ctx.roles, "dashboard.view")) {
      throw new ApiError("FORBIDDEN", "No access to the dashboard", 403);
    }
    const end = new Date();
    const daysAgo = (days: number) => new Date(end.getTime() - days * DAY_MS);

    const [week, month] = await Promise.all([
      statsBetween(daysAgo(7), end),
      statsBetween(daysAgo(30), end),
    ]);

    return ok({ week, month });
  });
}
