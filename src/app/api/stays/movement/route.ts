import { NextRequest, NextResponse } from "next/server";
import { ApiError, handle, requirePermission } from "@/lib/api";
import { prisma } from "@/lib/prisma";
import { toCsv } from "@/lib/csv";
import { getBillingSettings, stayInclude, toStayDTO } from "@/lib/stays";
import { MOVEMENT_LABELS, type MovementKind, PAYMENT_STATE_LABELS, inMovement, istDate, istTime } from "@/lib/stay-billing";
import { SHEET_HEADER, movementSheet, sheetCells } from "@/lib/stay-movement";
import { pendingArrivals } from "@/lib/stay-times";

export const dynamic = "force-dynamic";

const download = (header: string[], body: (string | number | null)[][], name: string) =>
  new NextResponse(toCsv(header, body), {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${name}.csv"`,
      "Cache-Control": "private, no-store",
    },
  });

/**
 * GET /api/stays/movement?kind= — the movement report as a CSV download.
 * kind=sheet is the front office's sheet, one line per person.
 */
export async function GET(req: NextRequest) {
  return handle(async () => {
    await requirePermission("rooms.view");
    const asked = new URL(req.url).searchParams.get("kind") ?? "stay";
    const kind = asked as MovementKind;
    if (asked !== "sheet" && !(kind in MOVEMENT_LABELS)) throw new ApiError("VALIDATION", "Unknown report", 400);
    const [rows, settings] = await Promise.all([
      prisma.stay.findMany({ where: { status: { in: ["booked", "checked_in"] } }, include: stayInclude, orderBy: { checkIn: "asc" }, take: 2000 }),
      getBillingSettings(),
    ]);
    const now = new Date();
    if (asked === "sheet") {
      const sections = movementSheet(rows.map((s) => toStayDTO(s, settings.gstRatePct)), now);
      const body = sections.flatMap((section) => section.rows.map((r, i) => [section.title, ...sheetCells(r, i)]));
      return download(["List", ...SHEET_HEADER], body, `tre-movement-sheet-${istDate(now)}`);
    }
    const picked = rows.filter((s) => inMovement(kind, { ...s, pending: pendingArrivals(s) }, now)).map((s) => toStayDTO(s, settings.gstRatePct));
    const header = [
      "Group", "Guest", "Phone", "Email", "Companion", "Room", "Category", "Occupancy", "Dates", "Status",
      "Check-in date", "Check-in time", "Check-out date", "Check-out time", "Nights", "Actual check-in", "Actual check-out", "Reference",
      "Pickup", "Pickup time", "Pickup location", "Drop", "Drop time", "Drop location",
      "Total (INR)", "Received (INR)", "Balance (INR)", "Payment", "Invoice", "Note",
    ];
    const rupees = (p: number) => (p / 100).toFixed(2);
    const stamp = (d: Date | null) => (d ? `${istDate(d)} ${istTime(d)}` : "");
    const body: (string | number | null)[][] = [];
    for (const s of picked) {
      const full = rows.find((r) => r.id === s.id)!;
      body.push(
        [
          MOVEMENT_LABELS[kind], s.guestName, s.guestPhone ?? "", s.guestEmail ?? "", s.companionName ?? "", s.roomCode,
          s.roomCategory === "premium" ? "Deluxe / Premium" : "Executive", s.occupancy, s.tentative ? "Tentative" : "Confirmed", s.status,
          istDate(full.checkIn), istTime(full.checkIn), istDate(full.checkOut), istTime(full.checkOut), String(s.nights),
          stamp(full.checkedInAt), stamp(full.checkedOutAt), s.reference,
          s.pickupMode === "tre" ? "Tre" : "Self", s.pickupAt ? `${istDate(new Date(s.pickupAt))} ${istTime(new Date(s.pickupAt))}` : "", s.pickupLocation ?? "",
          s.dropMode === "tre" ? "Tre" : "Self", s.dropAt ? `${istDate(new Date(s.dropAt))} ${istTime(new Date(s.dropAt))}` : "", s.dropLocation ?? "",
          rupees(s.totalPaise), rupees(s.paidPaise), rupees(s.balancePaise), PAYMENT_STATE_LABELS[s.paymentState], s.invoiceNumber ?? "", s.note ?? "",
        ],
      );
    }
    return download(header, body, `tre-movement-${kind}-${istDate(now)}`);
  });
}
