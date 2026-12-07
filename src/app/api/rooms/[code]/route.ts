import { NextRequest } from "next/server";
import { ApiError, handle, ok, requirePermission } from "@/lib/api";
import { prisma } from "@/lib/prisma";
import { roomPatchSchema } from "@/lib/stay-schemas";

export const dynamic = "force-dynamic";

/** PATCH /api/rooms/:code — mark a room ready / blocked / under maintenance, or leave a note. */
export async function PATCH(req: NextRequest, { params }: { params: { code: string } }) {
  return handle(async () => {
    const ctx = await requirePermission("rooms.manage");
    const input = roomPatchSchema.parse(await req.json());
    const room = await prisma.room.findUnique({ where: { code: params.code } });
    if (!room) throw new ApiError("NOT_FOUND", "Room not found", 404);

    if (input.status && input.status !== "ready") {
      // Taking a room out of service under a guest, or over a booking, would
      // strand them — say so rather than let the board and the bookings disagree.
      // A guest in the room, or one due within two days. Bookings further out
      // are checked again at check-in, which refuses a room that is not ready.
      const soon = new Date(Date.now() + 2 * 86_400_000);
      const inUse = await prisma.stay.findFirst({
        where: {
          roomCode: room.code,
          OR: [{ status: "checked_in" }, { status: "booked", checkIn: { lt: soon }, checkOut: { gt: new Date() } }],
        },
        select: { status: true, guest: { select: { fullName: true } } },
      });
      if (inUse) {
        throw new ApiError(
          "ROOM_IN_USE",
          `Room ${room.code} ${inUse.status === "checked_in" ? "has" : "is booked for"} ${inUse.guest.fullName}. Move or cancel that stay first.`,
          409,
        );
      }
    }
    const updated = await prisma.room.update({
      where: { code: room.code },
      data: {
        ...(input.status ? { status: input.status } : {}),
        ...(input.note !== undefined ? { note: input.note || null } : {}),
        ...(input.hkNote !== undefined ? { hkNote: input.hkNote || null } : {}),
      },
    });
    await prisma.activity.create({
      data: {
        actorSub: ctx.sub,
        actorRole: ctx.roles[0] ?? "STAFF",
        actorName: ctx.name,
        actionType: "room_updated",
        metadata: { room: room.code, from: room.status, to: updated.status },
      },
    });
    return ok(updated);
  });
}
