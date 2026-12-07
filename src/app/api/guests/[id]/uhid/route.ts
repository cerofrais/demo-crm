/**
 * POST /api/guests/:id/uhid — issue a UHID to a guest who has arrived.
 *
 * Check-in on the Rooms screen issues one by itself; this is for arrivals the
 * Rooms screen did not record. Needs uhid.issue. Returns the existing UHID,
 * changing nothing, if the guest already has one.
 *
 * PATCH /api/guests/:id/uhid — correct a wrong one. Needs uhid.edit.
 */
import { NextRequest } from "next/server";
import { z } from "zod";
import { handle, ok, requirePermission, ApiError } from "@/lib/api";
import { prisma } from "@/lib/prisma";
import { changeUhid, issueUhid } from "@/lib/uhid";

export const dynamic = "force-dynamic";

const schema = z.object({ arrivalDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "arrivalDate must be yyyy-mm-dd") });

export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  return handle(async () => {
    const ctx = await requirePermission("uhid.issue");
    const { arrivalDate } = schema.parse(await req.json());
    const arrivedAt = new Date(`${arrivalDate}T12:00:00+05:30`);
    if (Number.isNaN(arrivedAt.getTime()) || arrivalDate < "2020-01-01") {
      throw new ApiError("BAD_REQUEST", "That is not a usable arrival date", 400);
    }
    const guest = await prisma.guest.findFirst({ where: { id: params.id, deletedAt: null }, select: { id: true } });
    if (!guest) throw new ApiError("NOT_FOUND", "Guest not found", 404);
    return ok(await issueUhid(guest.id, arrivedAt, { sub: ctx.sub, role: ctx.roles[0] ?? "STAFF", name: ctx.name }));
  });
}

const changeSchema = z.object({ uhid: z.string().min(1).max(40), confirmAhead: z.boolean().optional() }).strict();

export async function PATCH(req: NextRequest, { params }: { params: { id: string } }) {
  return handle(async () => {
    const ctx = await requirePermission("uhid.edit");
    const { uhid, confirmAhead } = changeSchema.parse(await req.json());
    const guest = await prisma.guest.findFirst({ where: { id: params.id, deletedAt: null }, select: { id: true } });
    if (!guest) throw new ApiError("NOT_FOUND", "Guest not found", 404);
    return ok(
      await changeUhid(guest.id, uhid, { sub: ctx.sub, role: ctx.roles[0] ?? "STAFF", name: ctx.name }, { confirmAhead }),
    );
  });
}
