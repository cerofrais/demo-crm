import { NextRequest } from "next/server";
import type { Prisma } from "@prisma/client";
import { handle, ok, requirePermission } from "@/lib/api";
import { prisma } from "@/lib/prisma";
import { createStaySchema } from "@/lib/stay-schemas";
import { createStay, getBillingSettings, stayInclude, toStayDTO } from "@/lib/stays";
import { type MovementKind, MOVEMENT_LABELS, inMovement } from "@/lib/stay-billing";
import { pendingArrivals } from "@/lib/stay-times";

export const dynamic = "force-dynamic";

/**
 * GET /api/stays?kind=current|stay|today|tomorrow|thismonth|nextmonth|tentative|confirmed|all|records&q=
 * The movement report. `current` is every open booking and guest in the house;
 * `all` includes finished and cancelled stays too; `records` is the past stays
 * entered as records.
 */
export async function GET(req: NextRequest) {
  return handle(async () => {
    await requirePermission("rooms.view");
    const url = new URL(req.url);
    const kind = (url.searchParams.get("kind") ?? "current") as MovementKind | "all" | "records" | "current";
    const q = url.searchParams.get("q")?.trim();
    const settings = await getBillingSettings();
    const isMovement = kind in MOVEMENT_LABELS;
    const open: Prisma.StayWhereInput = { status: { in: ["booked", "checked_in"] } };
    // Only the stays this view can show are read, so a long run of finished stays
    // or past-stay records can never push today's bookings past the 500 cap.
    const scope: Prisma.StayWhereInput =
      kind === "records" ? { recordOnly: true } : kind === "current" ? { ...open, recordOnly: false } : isMovement ? open : {};
    const rows = await prisma.stay.findMany({
      where: {
        ...scope,
        ...(q
          ? {
              OR: [
                { guest: { fullName: { contains: q, mode: "insensitive" } } },
                { guest: { phone: { contains: q } } },
                { companionName: { contains: q, mode: "insensitive" } },
                { roomCode: { equals: q.toUpperCase() } },
                { invoiceNumber: { contains: q, mode: "insensitive" } },
              ],
            }
          : {}),
      },
      include: stayInclude,
      orderBy: { checkIn: kind === "records" ? "desc" : "asc" },
      take: 500,
    });
    const now = new Date();
    const picked = isMovement ? rows.filter((s) => inMovement(kind as MovementKind, { ...s, pending: pendingArrivals(s) }, now)) : rows;
    return ok(picked.map((s) => toStayDTO(s, settings.gstRatePct)));
  });
}

/** POST /api/stays — book a room for an existing guest's lead. */
export async function POST(req: NextRequest) {
  return handle(async () => {
    const ctx = await requirePermission("rooms.manage");
    const input = createStaySchema.parse(await req.json());
    const stay = await createStay(input, { sub: ctx.sub, role: ctx.roles[0] ?? "STAFF", name: ctx.name });
    const settings = await getBillingSettings();
    return ok(toStayDTO(stay, settings.gstRatePct), undefined, 201);
  });
}
