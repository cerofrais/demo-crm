import { NextRequest } from "next/server";
import { handle, ok, requirePermission } from "@/lib/api";
import { prisma } from "@/lib/prisma";

export const dynamic = "force-dynamic";

/**
 * GET /api/stays/guests?q= — any guest in the directory, by name, phone or
 * email. Used to pick the second guest in a double room (an existing guest is
 * linked rather than duplicated) and to record a past stay for someone who
 * never had a lead. Unlike /api/stays/eligible it does not look at stages.
 */
export async function GET(req: NextRequest) {
  return handle(async () => {
    await requirePermission("rooms.manage");
    const q = new URL(req.url).searchParams.get("q")?.trim() ?? "";
    if (q.length < 2) return ok([]);
    const guests = await prisma.guest.findMany({
      where: {
        deletedAt: null,
        OR: [{ fullName: { contains: q, mode: "insensitive" } }, { phone: { contains: q } }, { email: { contains: q, mode: "insensitive" } }],
      },
      orderBy: { updatedAt: "desc" },
      take: 15,
      select: { id: true, fullName: true, phone: true, email: true, gender: true, city: true },
    });
    return ok(guests.map((g) => ({ guestId: g.id, guestName: g.fullName, phone: g.phone, email: g.email, gender: g.gender, city: g.city })));
  });
}
