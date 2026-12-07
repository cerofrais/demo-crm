/**
 * GET /api/visits — the visit history list. `format=csv` downloads every row
 * that matches, which takes the whole guest list out of the CRM, so it needs
 * visits.export, as the free-text details do.
 */
import { NextRequest, NextResponse } from "next/server";
import { handle, ok, requirePermission, ApiError } from "@/lib/api";
import { can } from "@/lib/rbac";
import { prisma } from "@/lib/prisma";
import { GENDER_LABELS, PAYMENT_LABELS, ROOM_CATEGORY_LABELS, VISIT_INCLUDE, toVisitDTO, visitWhere } from "@/lib/visits";

export const dynamic = "force-dynamic";

const PAGE = 100;

const cell = (value: unknown) => {
  let s = String(value ?? "");
  // A leading = + - @ would be run as a formula when the file is opened.
  if (/^[=@+\-]/.test(s) && !/^\+\d+$/.test(s)) s = `'${s}`;
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

export async function GET(req: NextRequest) {
  return handle(async () => {
    const ctx = await requirePermission("visits.view");
    const sp = req.nextUrl.searchParams;
    const where = visitWhere({
      q: sp.get("q") ?? undefined,
      month: sp.get("month") ?? undefined,
      payment: sp.get("payment") ?? undefined,
      link: sp.get("link") ?? undefined,
      flagged: sp.get("flagged") === "1",
    });
    const withDetails = can(ctx.roles, "visits.export");
    const orderBy = [{ arrivalDate: { sort: "desc" as const, nulls: "last" as const } }, { guestName: "asc" as const }];

    if (sp.get("format") === "csv") {
      if (!withDetails) throw new ApiError("FORBIDDEN", "Missing permission: visits.export", 403);
      const rows = (await prisma.visitRecord.findMany({ where, orderBy, include: VISIT_INCLUDE })).map((v) => toVisitDTO(v, true));
      const header = ["Arrival", "Departure", "Nights", "Name", "Gender", "Age", "Phone", "Email", "Nationality", "Occupancy", "Room category", "Room", "Paid/Complimentary", "Age on the list", "Did not arrive", "Additional details", "Checks", "Sheet rows"];
      const body = rows.map((v) => [
        v.arrivalDate, v.departureDate, v.nights, v.guestName, v.gender ? GENDER_LABELS[v.gender] : "", v.shownAge, v.phone, v.email, v.nationality, v.occupancy,
        v.roomCategory ? ROOM_CATEGORY_LABELS[v.roomCategory] : "", v.roomCode, PAYMENT_LABELS[v.paymentType], v.age,
        v.didNotArrive ? "yes" : "",
        Object.entries(v.details ?? {}).map(([k, val]) => `${k}: ${val}`).join("; "),
        v.issues.join("; "), v.sheetRows,
      ]);
      // The BOM makes Excel read names as UTF-8.
      return new NextResponse(`﻿${[header, ...body].map((r) => r.map(cell).join(",")).join("\n")}\n`, {
        headers: {
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition": 'attachment; filename="visit-history.csv"',
          "Cache-Control": "no-store",
        },
      });
    }

    const page = Math.max(1, Math.min(1000, Number(sp.get("page")) || 1));
    const canEdit = can(ctx.roles, "visits.edit");
    const [rows, total, totals, rooms] = await Promise.all([
      prisma.visitRecord.findMany({ where, orderBy, include: VISIT_INCLUDE, skip: (page - 1) * PAGE, take: PAGE }),
      prisma.visitRecord.count({ where }),
      prisma.visitRecord.aggregate({ where, _sum: { nights: true } }),
      canEdit ? prisma.room.findMany({ select: { code: true, category: true }, orderBy: { sortOrder: "asc" } }) : [],
    ]);
    return ok({
      items: rows.map((v) => toVisitDTO(v, withDetails)),
      total,
      nights: totals._sum.nights ?? 0,
      page,
      pageSize: PAGE,
      canDownload: withDetails,
      canEdit,
      canManageRooms: can(ctx.roles, "rooms.manage"),
      rooms,
    });
  });
}
