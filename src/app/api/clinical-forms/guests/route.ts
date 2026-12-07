/**
 * GET /api/clinical-forms/guests?q= — find the guest to fill a form for.
 *
 * The whole guest directory, pre-arrival record or not: a walk-in who never
 * sent the screening form still gets an admission form. With nothing typed it
 * lists who a doctor is most likely after — guests in a room now, then the
 * guests whose forms were touched most recently.
 */
import { NextRequest } from "next/server";
import type { Prisma } from "@prisma/client";
import { handle, ok, requirePermission } from "@/lib/api";
import { prisma } from "@/lib/prisma";
import type { ClinicalGuestRowDTO } from "@/lib/clinical-forms/types";

export const dynamic = "force-dynamic";

const MAX = 50;

const select = {
  id: true,
  fullName: true,
  uhid: true,
  phone: true,
  _count: { select: { clinicalForms: true } },
  stays: { where: { status: "checked_in" }, select: { roomCode: true }, take: 1 },
  companionStays: { where: { status: "checked_in" }, select: { roomCode: true }, take: 1 },
} satisfies Prisma.GuestSelect;

type Row = Prisma.GuestGetPayload<{ select: typeof select }>;

const toRow = (g: Row): ClinicalGuestRowDTO => ({
  id: g.id,
  fullName: g.fullName,
  uhid: g.uhid,
  phone: g.phone,
  formCount: g._count.clinicalForms,
  inRoom: g.stays[0]?.roomCode ?? g.companionStays[0]?.roomCode ?? null,
});

export async function GET(req: NextRequest) {
  return handle(async () => {
    await requirePermission("clinical.view");
    const q = (req.nextUrl.searchParams.get("q") ?? "").trim().slice(0, 100);

    if (q) {
      const guests = await prisma.guest.findMany({
        where: {
          deletedAt: null,
          OR: [
            { fullName: { contains: q, mode: "insensitive" } },
            { phone: { contains: q } },
            { email: { contains: q, mode: "insensitive" } },
            { uhid: { contains: q, mode: "insensitive" } },
          ],
        },
        select,
        orderBy: { updatedAt: "desc" },
        take: MAX,
      });
      return ok({ items: guests.map(toRow) });
    }

    const [inHouse, recentForms] = await Promise.all([
      prisma.guest.findMany({
        where: {
          deletedAt: null,
          OR: [
            { stays: { some: { status: "checked_in" } } },
            { companionStays: { some: { status: "checked_in" } } },
          ],
        },
        select,
        orderBy: { fullName: "asc" },
        take: MAX,
      }),
      prisma.clinicalForm.findMany({
        where: { guest: { deletedAt: null } },
        select: { guestId: true },
        orderBy: { updatedAt: "desc" },
        take: 200,
      }),
    ]);
    const shown = new Set(inHouse.map((g) => g.id));
    const recentIds = [...new Set(recentForms.map((f) => f.guestId))]
      .filter((id) => !shown.has(id))
      .slice(0, Math.max(0, MAX - inHouse.length));
    const recent = recentIds.length
      ? await prisma.guest.findMany({ where: { id: { in: recentIds } }, select })
      : [];
    recent.sort((a, b) => recentIds.indexOf(a.id) - recentIds.indexOf(b.id));

    return ok({ items: [...inHouse, ...recent].map(toRow) });
  });
}
