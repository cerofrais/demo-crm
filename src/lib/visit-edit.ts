/**
 * Correcting a Visit History row.
 *
 * A row on no booking is just the list's own record: anything on it may be
 * changed, and choosing a room there reserves nothing. A row that mirrors a
 * room booking is different — its room and dates ARE the booking's, so changing
 * them changes the booking, with every rule a booking has (lib/stays.ts), and
 * the rest of the booking's figures can only be changed in Rooms.
 */
import { Prisma, type RoomCategory, type StayStatus, type VisitRecord } from "@prisma/client";
import { z } from "zod";
import { prisma } from "./prisma";
import { ApiError } from "./api";
import { normalizeStayPhone } from "./stay-people";
import { updateStay, type Actor, type StayPatch } from "./stays";
import { VISIT_INCLUDE, type VisitCard } from "./visits";

const day = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Use a date like 2026-11-20")
  .refine((v) => {
    const d = new Date(`${v}T00:00:00.000Z`);
    return !Number.isNaN(d.getTime()) && d.toISOString().startsWith(v);
  }, "That date does not exist");

export const patchVisitSchema = z
  .object({
    arrivalDate: day.nullable(),
    departureDate: day.nullable(),
    nights: z.number().int().min(0).max(366).nullable(),
    guestName: z.string().trim().min(1, "A name is needed").max(160),
    phone: z.string().trim().max(32).nullable(),
    email: z.string().trim().max(200).nullable(),
    nationality: z.string().trim().max(60).nullable(),
    occupancy: z.enum(["single", "double", "triple", "group", "day_tour"]).nullable(),
    paymentType: z.enum(["paid", "complimentary", "gift_voucher", "unknown"]),
    age: z.number().int().min(1).max(110).nullable(),
    didNotArrive: z.boolean(),
    roomCode: z.string().trim().max(8).nullable(),
    roomCategory: z.enum(["premium", "executive"]).nullable(),
    details: z.record(z.string().max(60), z.string().trim().max(2000)),
    clearIssues: z.boolean(),
  })
  .partial()
  .strict();

export type VisitPatch = z.infer<typeof patchVisitSchema>;

export type EditableVisit = VisitRecord & { stay: { status: StayStatus; recordOnly: boolean } | null; guest?: VisitCard | null };

export type VisitEditPlan =
  | { ok: false; error: string }
  | {
      ok: true;
      /** Changes that belong to the booking behind the row. */
      stayPatch: StayPatch | null;
      /** Changes to the row itself. Null when there are none. */
      data: Prisma.VisitRecordUncheckedUpdateInput | null;
      /** What changed, by name, for the activity log. */
      changed: string[];
    };

const isoDay = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);
const dayDate = (iso: string | null) => (iso ? new Date(`${iso}T00:00:00.000Z`) : null);
const daysBetween = (a: string, d: string) => Math.round((Date.parse(`${d}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);

export const isBooked = (row: { stayId: string | null; stay: { status: StayStatus } | null }) =>
  !!row.stayId && !!row.stay && row.stay.status !== "cancelled";

export function planVisitEdit(
  row: EditableVisit,
  patch: VisitPatch,
  rooms: { code: string; category: RoomCategory }[],
  editor: { name: string; at: Date },
): VisitEditPlan {
  const fail = (error: string): VisitEditPlan => ({ ok: false, error });
  const data: Prisma.VisitRecordUncheckedUpdateInput = {};
  const changed: string[] = [];
  const set = <K extends keyof Prisma.VisitRecordUncheckedUpdateInput>(key: K, value: Prisma.VisitRecordUncheckedUpdateInput[K], label: string) => {
    data[key] = value;
    changed.push(label);
  };
  const differs = <K extends keyof VisitPatch>(key: K, current: unknown) => patch[key] !== undefined && (patch[key] || null) !== (current || null);

  // ── The person ──
  if (patch.guestName !== undefined && patch.guestName !== row.guestName) set("guestName", patch.guestName, "name");
  if (differs("phone", row.phone)) {
    const phone = patch.phone ? normalizeStayPhone(patch.phone) : null;
    if (patch.phone && !phone) return fail("Enter the phone number with its country code, like +91 98765 43210.");
    if (phone !== row.phone) set("phone", phone, "phone");
  }
  if (patch.email !== undefined) {
    const email = patch.email?.toLowerCase() || null;
    if (email !== row.email) {
      if (email && !/^[^\s@,;]+@[^\s@,;]+\.[a-z]{2,}$/.test(email)) return fail("That email address does not look right.");
      set("email", email, "email");
    }
  }
  if (differs("nationality", row.nationality)) set("nationality", patch.nationality?.toUpperCase() || null, "nationality");
  if (patch.age !== undefined && patch.age !== row.age) {
    set("age", patch.age, "age");
    // Clearing it hands the age back to the date of birth.
    data.ageCorrected = patch.age !== null;
  }
  if (patch.paymentType !== undefined && patch.paymentType !== row.paymentType) set("paymentType", patch.paymentType, "payment");
  if (patch.details !== undefined) {
    const before = (row.details ?? {}) as Record<string, string>;
    const after = { ...before };
    for (const [key, value] of Object.entries(patch.details)) {
      if (value) after[key] = value;
      else delete after[key];
    }
    const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
    if ([...keys].some((k) => before[k] !== after[k])) set("details", after, "additional details");
  }
  if (patch.clearIssues && row.issues.length) set("issues", [], "checking note cleared");

  // ── The visit ──
  const was = { arrival: isoDay(row.arrivalDate), departure: isoDay(row.departureDate) };
  const arrival = patch.arrivalDate !== undefined ? patch.arrivalDate : was.arrival;
  const departure = patch.departureDate !== undefined ? patch.departureDate : was.departure;
  const arrivalChanged = arrival !== was.arrival;
  const departureChanged = departure !== was.departure;
  const roomChanged = patch.roomCode !== undefined && (patch.roomCode || null) !== row.roomCode;
  const room = patch.roomCode ? rooms.find((r) => r.code === patch.roomCode!.toUpperCase()) : undefined;
  if (roomChanged && patch.roomCode && !room) return fail(`There is no room ${patch.roomCode}.`);
  let stayPatch: StayPatch | null = null;

  if (isBooked(row)) {
    if (differs("occupancy", row.occupancy)) return fail("This row comes from a room booking. Change the occupancy on the booking in Rooms.");
    if (patch.didNotArrive !== undefined && patch.didNotArrive !== row.didNotArrive) {
      return fail("This row comes from a room booking. If the guest is not coming, cancel the booking in Rooms.");
    }
    if (patch.nights !== undefined && patch.nights !== row.nights && !arrivalChanged && !departureChanged) {
      return fail("Nights follow the booked dates. Change the arrival or departure instead.");
    }
    if (!roomChanged && patch.roomCategory !== undefined && patch.roomCategory !== row.roomCategory) {
      return fail("The category is that of the booked room. Choose a different room instead.");
    }
    if (roomChanged && !room) return fail("A booking has to have a room. To remove it, cancel the booking in Rooms.");
    if ((arrivalChanged && !arrival) || (departureChanged && !departure)) return fail("A booking needs both its arrival and departure dates.");
    if (roomChanged || arrivalChanged || departureChanged) {
      stayPatch = {
        ...(roomChanged ? { roomCode: room!.code } : {}),
        // The second guest's row moves their own dates, not the first guest's.
        ...(arrivalChanged ? (row.stayRole === "companion" ? { companionCheckInDate: arrival! } : { checkInDate: arrival! }) : {}),
        ...(departureChanged ? (row.stayRole === "companion" ? { companionCheckOutDate: departure! } : { checkOutDate: departure! }) : {}),
      };
      if (roomChanged) changed.push("room");
      if (arrivalChanged) changed.push("arrival");
      if (departureChanged) changed.push("departure");
    }
  } else {
    if (arrivalChanged || departureChanged) {
      if (arrival && departure && departure < arrival) return fail("Departure cannot be before arrival.");
      if (arrivalChanged) set("arrivalDate", dayDate(arrival), "arrival");
      if (departureChanged) set("departureDate", dayDate(departure), "departure");
    }
    // With both dates known the nights are counted from them, not typed.
    const counted = (arrivalChanged || departureChanged) && arrival && departure ? daysBetween(arrival, departure) : undefined;
    const nights = counted ?? patch.nights;
    if (nights !== undefined && nights !== row.nights) {
      set("nights", nights, "nights");
      data.dayVisit = nights === 0;
    }
    if (differs("occupancy", row.occupancy)) set("occupancy", patch.occupancy || null, "occupancy");
    if (patch.didNotArrive !== undefined && patch.didNotArrive !== row.didNotArrive) set("didNotArrive", patch.didNotArrive, "did not arrive");
    if (roomChanged) {
      set("roomCode", room?.code ?? null, "room");
      // A room settles the category; clearing it leaves whatever was chosen.
      const category = room ? room.category : patch.roomCategory !== undefined ? patch.roomCategory : row.roomCategory;
      if (category !== row.roomCategory) set("roomCategory", category, "room category");
    } else if (patch.roomCategory !== undefined && patch.roomCategory !== row.roomCategory) {
      set("roomCategory", patch.roomCategory, "room category");
      const current = rooms.find((r) => r.code === row.roomCode);
      if (current && current.category !== patch.roomCategory) set("roomCode", null, "room");
    }
  }

  const own = Object.keys(data).length > 0;
  if (own) {
    data.editedAt = editor.at;
    data.editedByName = editor.name;
  }
  return { ok: true, stayPatch, data: own ? data : null, changed };
}

const withStay = VISIT_INCLUDE;

export async function updateVisit(
  id: string,
  patch: VisitPatch,
  actor: Actor,
  may: { manageRooms: boolean; editDetails: boolean },
): Promise<EditableVisit> {
  const row = await prisma.visitRecord.findUnique({ where: { id }, include: withStay });
  if (!row) throw new ApiError("NOT_FOUND", "That visit was not found", 404);
  if (patch.details !== undefined && !may.editDetails) throw new ApiError("FORBIDDEN", "Missing permission: visits.export", 403);
  const rooms = await prisma.room.findMany({ select: { code: true, category: true } });
  const plan = planVisitEdit(row, patch, rooms, { name: actor.name, at: new Date() });
  if (!plan.ok) throw new ApiError("VALIDATION", plan.error, 400);

  if (plan.stayPatch) {
    if (!may.manageRooms) throw new ApiError("FORBIDDEN", "Changing a booked room or its dates needs the 'Manage rooms and stays' permission.", 403);
    // First: if the booking refuses (room taken, stay finished), nothing is saved.
    await updateStay(row.stayId!, plan.stayPatch, actor);
  }
  if (plan.data) await prisma.visitRecord.update({ where: { id }, data: plan.data });
  if (plan.changed.length) {
    await prisma.activity.create({
      data: {
        guestId: row.guestId,
        actorSub: actor.sub,
        actorRole: actor.role,
        actorName: actor.name,
        actionType: "visit_edited",
        metadata: { visitId: id, guest: row.guestName, fields: plan.changed },
      },
    });
  }
  return prisma.visitRecord.findUniqueOrThrow({ where: { id }, include: withStay });
}
