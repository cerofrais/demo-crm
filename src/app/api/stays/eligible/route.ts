import { NextRequest } from "next/server";
import { handle, ok, requirePermission } from "@/lib/api";
import { prisma } from "@/lib/prisma";
import { BOOKABLE_STAGES } from "@/lib/stays";
import { stageLabel } from "@/lib/kanban";

export const dynamic = "force-dynamic";

/**
 * GET /api/stays/eligible?q= — guests who can be booked into a room: those
 * with a live lead at Doctor Consultation, Booking Confirmed or Converted. Also returns the lead's own
 * booking details so the form can start from them.
 */
export async function GET(req: NextRequest) {
  return handle(async () => {
    await requirePermission("rooms.manage");
    const q = new URL(req.url).searchParams.get("q")?.trim() ?? "";
    if (q.length < 2) return ok([]);
    const leads = await prisma.enquiry.findMany({
      where: {
        deletedAt: null,
        stage: { in: BOOKABLE_STAGES },
        guest: {
          deletedAt: null,
          OR: [{ fullName: { contains: q, mode: "insensitive" } }, { phone: { contains: q } }, { email: { contains: q, mode: "insensitive" } }],
        },
      },
      orderBy: { lastActivityAt: "desc" },
      take: 20,
      select: {
        id: true,
        stage: true,
        occupancy: true,
        companionName: true,
        stayDays: true,
        pricePerDayINR: true,
        roomCategory: true,
        preferredCheckIn: true,
        guest: { select: { id: true, fullName: true, phone: true, email: true, gender: true } },
      },
    });
    return ok(
      leads.map((l) => ({
        enquiryId: l.id,
        stage: l.stage,
        stageLabel: stageLabel(l.stage),
        guestId: l.guest.id,
        guestName: l.guest.fullName,
        phone: l.guest.phone,
        email: l.guest.email,
        gender: l.guest.gender,
        occupancy: l.occupancy,
        companionName: l.companionName,
        stayDays: l.stayDays,
        pricePerDayINR: l.pricePerDayINR,
        roomCategory: l.roomCategory,
        preferredCheckIn: l.preferredCheckIn?.toISOString() ?? null,
      })),
    );
  });
}
