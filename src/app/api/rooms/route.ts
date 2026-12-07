import { handle, ok, requirePermission } from "@/lib/api";
import { prisma } from "@/lib/prisma";
import { getBillingSettings, stayInclude, toStayDTO } from "@/lib/stays";

export const dynamic = "force-dynamic";

/**
 * GET /api/rooms — the board: every room with who is in it now and who is
 * coming next. Read by every role that can see Rooms.
 */
export async function GET() {
  return handle(async () => {
    await requirePermission("rooms.view");
    const [rooms, active, settings] = await Promise.all([
      prisma.room.findMany({ orderBy: { sortOrder: "asc" } }),
      prisma.stay.findMany({
        where: { status: { in: ["booked", "checked_in"] } },
        include: stayInclude,
        orderBy: { checkIn: "asc" },
      }),
      getBillingSettings(),
    ]);
    const asOf = new Date();
    const dtos = active.map((s) => toStayDTO(s, settings.gstRatePct));
    return ok(
      rooms.map((r) => {
        const mine = dtos.filter((s) => s.roomCode === r.code);
        const now = mine.find((s) => s.status === "checked_in") ?? null;
        // The next booking still to come beats a stale one whose dates have passed.
        const booked = mine.filter((s) => s.status === "booked");
        const next = booked.find((s) => new Date(s.checkOut) > asOf) ?? booked[0] ?? null;
        return {
          code: r.code,
          category: r.category,
          wing: r.wing,
          status: r.status,
          note: r.note,
          hkNote: r.hkNote,
          current: now,
          next,
        };
      }),
    );
  });
}
