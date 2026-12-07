import { NextRequest } from "next/server";
import type { LeadSource, Prisma } from "@prisma/client";
import { handle, ok, requireSession, ApiError } from "@/lib/api";
import { can } from "@/lib/rbac";
import { prisma } from "@/lib/prisma";
import { resolveReportRange } from "@/lib/report-range";
import { deletedLeadColumn, mergeMatrixRows, mergeTaggedRows } from "@/lib/source-matrix";
import { cardTags } from "@/lib/lead-tags";
import { sourceWhere, leadSourceKey } from "@/lib/lead-source";

export const dynamic = "force-dynamic";

/**
 * Source x stage matrix — leads CREATED within the picked range, broken down
 * by their CURRENT stage. There's no stage-history log, so "stage as of a
 * past date" isn't something we can answer; filtering on creation date and
 * showing where those leads stand today is the only sound reading of "this
 * matrix, for this date range." Same unscoped-by-staff shape as before this
 * filter existed — every role with reports.own sees the full org matrix.
 * Deleted leads are counted too, in Lost / Dead (see deletedLeadColumn), unlike
 * on the Dashboard and the Performance table. A lead merged into another card
 * is not: that card already counts it.
 * A website lead is counted under the form it came from.
 * With `by=tags` each row also carries the tags its leads show on their cards,
 * so the Source x stage tab can leave tags out without asking again.
 */
export async function GET(req: NextRequest) {
  return handle(async () => {
    const ctx = await requireSession();
    if (!can(ctx.roles, "reports.own")) {
      throw new ApiError("FORBIDDEN", "No access to reports", 403);
    }
    const { start, end, period } = resolveReportRange(req.nextUrl.searchParams);

    // Same optional campaign/source narrowing as the Performance table —
    // "source" here just adds an extra equality filter on top of the
    // group-by-source itself (e.g. isolate one campaign's stage spread
    // without changing the source breakdown).
    const source = req.nextUrl.searchParams.get("source") || undefined;
    const campaignLabel = req.nextUrl.searchParams.get("campaignLabel")?.trim() || undefined;

    const where: Prisma.EnquiryWhereInput = {
      createdAt: { gte: start, lte: end },
      ...(source && sourceWhere<LeadSource>(source)),
      ...(campaignLabel && { campaignLabel: { contains: campaignLabel, mode: "insensitive" } }),
    };
    const merged = await prisma.leadMerge.findMany({ where: { undoneAt: null }, select: { sourceEnquiryId: true } });
    const gone: Prisma.EnquiryWhereInput = {
      deletedAt: { not: null },
      id: { notIn: merged.map((m) => m.sourceEnquiryId) },
    };
    const meta = { period, startDate: start.toISOString(), endDate: end.toISOString() };

    if (req.nextUrl.searchParams.get("by") === "tags") {
      const read = (extra: Prisma.EnquiryWhereInput) =>
        prisma.enquiry.findMany({
          where: { ...where, ...extra },
          select: {
            source: true,
            websiteForm: true,
            stage: true,
            tags: true,
            isReturningFlag: true,
            campaignLabel: true,
            guest: { select: { dateOfBirth: true, phone: true, tags: true } },
          },
        });
      const [live, deleted] = await Promise.all([read({ deletedAt: null }), read(gone)]);
      const row = (e: (typeof live)[number], stage: string) => ({
        source: leadSourceKey(e),
        stage,
        count: 1,
        tags: cardTags(e.tags, e.guest, e),
      });
      return ok(
        mergeTaggedRows([
          ...live.map((e) => row(e, e.stage)),
          ...deleted.map((e) => row(e, deletedLeadColumn(e.stage))),
        ]),
        meta,
      );
    }

    const grouped = (extra: Prisma.EnquiryWhereInput) =>
      prisma.enquiry.groupBy({ by: ["source", "websiteForm", "stage"], where: { ...where, ...extra }, _count: true });
    const [live, deleted] = await Promise.all([
      grouped({ deletedAt: null }),
      grouped(gone),
    ]);
    const rows = [
      ...live.map((g) => ({ source: leadSourceKey(g), stage: g.stage, count: g._count })),
      ...deleted.map((g) => ({ source: leadSourceKey(g), stage: deletedLeadColumn(g.stage), count: g._count })),
    ];

    return ok(mergeMatrixRows(rows), meta);
  });
}
