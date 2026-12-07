/**
 * Booking a guest into a room, and everything that follows from it.
 *
 * Rules this file holds in one place:
 *   - A stay is made for an existing guest, from a lead at Doctor
 *     Consultation, Booking Confirmed or Converted. Anything else is a
 *     conversation, not a booking.
 *   - Each person in a room may have booked dates of their own, and actual
 *     arrival and departure times (lib/stay-times.ts). The stay's checkIn and
 *     checkOut are the room's period, which is what is held and billed.
 *   - A room cannot be double-booked. The room row is locked for the length of
 *     the check so two people booking at once cannot both win.
 *   - Checking in moves the lead to Converted; nothing else moves a lead.
 *   - Every change is mirrored onto Visit History (lib/stay-visits.ts).
 *   - Changes the client would notice bump `revision`. The client is only ever
 *     emailed when a person presses send — `notifiedRevision` is what lets the
 *     screen say "3 changes the client hasn't been told about".
 */
import type { EnquiryStage, Prisma, RoomCategory } from "@prisma/client";
import { prisma } from "./prisma";
import { ApiError } from "./api";
import { applyStageTransition } from "./stage-transition";
import { affectsVisited, refreshGuestVisited } from "./guest-visits";
import { syncEnquiryTags } from "./tags-service";
import { getMailbox } from "./mailboxes";
import { sendEmail } from "./mailer";
import { logger } from "./logger";
import { issueUhidsOnArrival } from "./uhid";
import { mirrorStay, releaseStayVisits } from "./stay-visits";
import { renderInvoicePdf, type InvoiceDocument } from "./invoice-pdf";
import { normalizeStayPhone, planCompanion } from "./stay-people";
import { type ActualTimes, type Period, type TimesPlan, type Who, bookedFor, peopleOf, planCheckIn, planCheckOut, planCorrection, roomPeriod } from "./stay-times";
import {
  type ExtraLine,
  type InvoiceTotals,
  type StaySnapshot,
  computeInvoice,
  deleteBlocker,
  describeChanges,
  financialYear,
  formatInvoiceNumber,
  BOOKABLE_STAGES,
  EMAIL_STAGES,
  fromIst,
  inr,
  istDate,
  istTime,
  nightsBetween,
} from "./stay-billing";

export { BOOKABLE_STAGES };

export interface Actor {
  sub: string;
  role: string;
  name: string;
}

export interface StayInput {
  guestId: string;
  /** The lead behind a booking. Absent only on a past-stay record. */
  enquiryId?: string | null;
  /** A past stay entered as a record — no invoice, payments or emails. */
  recordOnly?: boolean;
  roomCode: string;
  occupancy: "single" | "double";
  companionName?: string | null;
  companionGender?: string | null;
  /** An existing guest as the second occupant; otherwise the name makes one. */
  companionGuestId?: string | null;
  companionPhone?: string | null;
  /** Recorded on the guest if they have none on file. */
  guestGender?: string | null;
  checkInDate: string;
  checkInTime: string;
  checkOutDate: string;
  checkOutTime: string;
  /** The second guest's own booked times. Null or absent: the same as above. */
  companionCheckInDate?: string | null;
  companionCheckInTime?: string | null;
  companionCheckOutDate?: string | null;
  companionCheckOutTime?: string | null;
  /** Where the booking came from. Blank means Direct. */
  reference?: string | null;
  tentative?: boolean;
  pickupMode?: "self" | "tre";
  pickupDate?: string | null;
  pickupTime?: string | null;
  pickupLocation?: string | null;
  dropMode?: "self" | "tre";
  dropDate?: string | null;
  dropTime?: string | null;
  dropLocation?: string | null;
  ratePerNightPaise: number;
  discountPct?: number;
  extras?: ExtraLine[];
  note?: string | null;
}

export type StayPatch = Partial<Omit<StayInput, "guestId" | "enquiryId" | "recordOnly">>;

const stayInclude = {
  guest: { select: { id: true, fullName: true, phone: true, email: true, city: true, gender: true } },
  companionGuest: { select: { id: true, fullName: true, phone: true, gender: true } },
  room: true,
  payments: { orderBy: { paidAt: "asc" as const } },
} satisfies Prisma.StayInclude;

export type StayRow = Prisma.StayGetPayload<{ include: typeof stayInclude }>;

// ── helpers ───────────────────────────────────────────────────────────────

function optDate(date?: string | null, time?: string | null): Date | null {
  if (!date) return null;
  return fromIst(date, time || "00:00");
}

function snapshotOf(s: {
  roomCode: string;
  occupancy: "single" | "double";
  companionName: string | null;
  checkIn: Date;
  checkOut: Date;
  tentative: boolean;
  pickupMode: "self" | "tre";
  pickupAt: Date | null;
  pickupLocation: string | null;
  dropMode: "self" | "tre";
  dropAt: Date | null;
  dropLocation: string | null;
  ratePerNightPaise: number;
  discountPct: number;
  extras: unknown;
  guestCheckIn: Date | null;
  guestCheckOut: Date | null;
  companionCheckIn: Date | null;
  companionCheckOut: Date | null;
}): StaySnapshot {
  return {
    guest: bookedFor(s, "guest"),
    companion: s.occupancy === "double" ? bookedFor(s, "companion") : null,
    roomCode: s.roomCode,
    occupancy: s.occupancy,
    companionName: s.companionName,
    checkIn: s.checkIn,
    checkOut: s.checkOut,
    tentative: s.tentative,
    pickupMode: s.pickupMode,
    pickupAt: s.pickupAt,
    pickupLocation: s.pickupLocation,
    dropMode: s.dropMode,
    dropAt: s.dropAt,
    dropLocation: s.dropLocation,
    ratePerNightPaise: s.ratePerNightPaise,
    discountPct: s.discountPct,
    extras: parseExtras(s.extras),
  };
}

export function parseExtras(raw: unknown): ExtraLine[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((e): e is { description: unknown; amountPaise: unknown; quantity?: unknown } => !!e && typeof e === "object")
    .map((e) => {
      const quantity = Number(e.quantity);
      const line: ExtraLine = { description: String(e.description ?? "").trim(), amountPaise: Math.round(Number(e.amountPaise) || 0) };
      // Stored only when it is more than the one unit a line has always meant.
      if (Number.isInteger(quantity) && quantity > 1) line.quantity = quantity;
      return line;
    })
    .filter((e) => e.description);
}

async function activity(
  actor: Actor,
  stay: { id: string; guestId: string; enquiryId: string | null },
  actionType: string,
  metadata: Record<string, unknown>,
) {
  await prisma.activity.create({
    data: {
      enquiryId: stay.enquiryId,
      guestId: stay.guestId,
      actorSub: actor.sub,
      actorRole: actor.role,
      actorName: actor.name,
      actionType,
      metadata: { stayId: stay.id, ...metadata } as Prisma.InputJsonValue,
    },
  });
}

/** Keeps the lead's own booking fields telling the same story as its stays. */
async function syncLeadBooking(enquiryId: string, category: RoomCategory, stay: {
  occupancy: "single" | "double";
  companionName: string | null;
  checkIn: Date;
  checkOut: Date;
  ratePerNightPaise: number;
}) {
  const active = await prisma.stay.count({ where: { enquiryId, status: { in: ["booked", "checked_in"] } } });
  await prisma.enquiry.update({
    where: { id: enquiryId },
    data: {
      occupancy: stay.occupancy,
      companionName: stay.occupancy === "double" ? stay.companionName : null,
      stayDays: nightsBetween(stay.checkIn, stay.checkOut),
      roomCount: Math.max(1, active),
      pricePerDayINR: Math.round(stay.ratePerNightPaise / 100),
      roomCategory: category,
      lastActivityAt: new Date(),
    },
  });
}

async function loadStay(id: string): Promise<StayRow> {
  const stay = await prisma.stay.findUnique({ where: { id }, include: stayInclude });
  if (!stay) throw new ApiError("NOT_FOUND", "Stay not found", 404);
  return stay;
}

function validateTimes(checkIn: Date, checkOut: Date, whose = "") {
  if (checkOut.getTime() <= checkIn.getTime()) {
    throw new ApiError("VALIDATION", `${whose}Check-out must be after check-in`, 400);
  }
}

/** A booked date and time as typed, keeping whatever of `current` was not sent. */
function typed(date: string | null | undefined, time: string | null | undefined, current: Date): Date {
  if (!date && !time) return current;
  return fromIst(date || istDate(current), time || istTime(current));
}

/**
 * Throws if the room is taken for any part of [checkIn, checkOut). Locks the
 * room first. A past-stay record also clashes with stays already recorded as
 * finished — two people can't have slept in one room at once (a couple is one
 * stay with a second guest, not two stays).
 */
async function assertRoomFree(
  tx: Prisma.TransactionClient,
  roomCode: string,
  checkIn: Date,
  checkOut: Date,
  opts: { excludeStayId?: string; includeFinished?: boolean } = {},
) {
  await tx.$queryRaw`SELECT "code" FROM "Room" WHERE "code" = ${roomCode} FOR UPDATE`;
  const clash = await tx.stay.findFirst({
    where: {
      roomCode,
      status: { in: opts.includeFinished ? ["booked", "checked_in", "checked_out"] : ["booked", "checked_in"] },
      checkIn: { lt: checkOut },
      checkOut: { gt: checkIn },
      ...(opts.excludeStayId ? { id: { not: opts.excludeStayId } } : {}),
    },
    select: { checkIn: true, checkOut: true, guest: { select: { fullName: true } } },
  });
  if (clash) {
    throw new ApiError(
      "ROOM_TAKEN",
      `Room ${roomCode} is already booked for ${clash.guest.fullName} from ${istDate(clash.checkIn)} to ${istDate(clash.checkOut)}.`,
      409,
    );
  }
}

/**
 * The second occupant as a guest record of their own. Done inside the booking's
 * transaction so a failed booking leaves no stray guest behind.
 */
async function resolveCompanion(
  tx: Prisma.TransactionClient,
  mainGuestId: string,
  input: { companionGuestId?: string | null; companionName?: string | null; companionPhone?: string | null; companionGender?: string | null },
): Promise<{ guestId: string; fullName: string } | null> {
  const phone = normalizeStayPhone(input.companionPhone);
  const owner = phone ? await tx.guest.findUnique({ where: { phone }, select: { id: true, deletedAt: true } }) : null;
  const plan = planCompanion({
    mainGuestId,
    ...input,
    phoneOwner: owner ? { id: owner.id, deleted: !!owner.deletedAt } : null,
  });
  if (plan.kind === "none") return null;
  if (plan.kind === "existing") {
    if (plan.guestId === mainGuestId) throw new ApiError("VALIDATION", "The second guest can't be the same person as the first.", 400);
    const g = await tx.guest.findFirst({ where: { id: plan.guestId, deletedAt: null }, select: { id: true, fullName: true, gender: true } });
    if (!g) throw new ApiError("NOT_FOUND", "That second guest was not found", 404);
    if (input.companionGender && !g.gender) await tx.guest.update({ where: { id: g.id }, data: { gender: input.companionGender } });
    return { guestId: g.id, fullName: g.fullName };
  }
  const created = await tx.guest.create({
    data: { fullName: plan.fullName, phone: plan.phone, gender: plan.gender },
    select: { id: true, fullName: true },
  });
  return { guestId: created.id, fullName: created.fullName };
}

// ── create ────────────────────────────────────────────────────────────────

export async function createStay(input: StayInput, actor: Actor): Promise<StayRow> {
  const recordOnly = !!input.recordOnly;
  const guestTimes: Period = { checkIn: fromIst(input.checkInDate, input.checkInTime), checkOut: fromIst(input.checkOutDate, input.checkOutTime) };
  validateTimes(guestTimes.checkIn, guestTimes.checkOut);
  const companionTimes: Period | null =
    input.occupancy === "double"
      ? {
          checkIn: typed(input.companionCheckInDate, input.companionCheckInTime, guestTimes.checkIn),
          checkOut: typed(input.companionCheckOutDate, input.companionCheckOutTime, guestTimes.checkOut),
        }
      : null;
  if (companionTimes) validateTimes(companionTimes.checkIn, companionTimes.checkOut, "Second guest: ");
  const period = roomPeriod(guestTimes, companionTimes);
  const { checkIn, checkOut } = period;
  if (recordOnly && checkOut.getTime() > Date.now()) {
    throw new ApiError(
      "VALIDATION",
      "A past-stay record must already have ended. For a stay that is current or still to come, make a normal booking.",
      400,
    );
  }
  // A booking names the second guest; an old record may not know who it was.
  if (!recordOnly && input.occupancy === "double" && !input.companionName?.trim() && !input.companionGuestId) {
    throw new ApiError("VALIDATION", "Name the second guest for a double room", 400);
  }

  let enquiryId: string | null = null;
  let guestGender: string | null = null;
  if (recordOnly) {
    const guest = await prisma.guest.findFirst({ where: { id: input.guestId, deletedAt: null }, select: { gender: true } });
    if (!guest) throw new ApiError("NOT_FOUND", "That guest was not found", 404);
    guestGender = guest.gender;
    // A lead may be attached for reference; it is never changed.
    if (input.enquiryId) {
      const lead = await prisma.enquiry.findFirst({ where: { id: input.enquiryId, guestId: input.guestId, deletedAt: null }, select: { id: true } });
      enquiryId = lead?.id ?? null;
    }
  } else {
    if (!input.enquiryId) throw new ApiError("VALIDATION", "A booking needs the guest's lead", 400);
    const lead = await prisma.enquiry.findFirst({
      where: { id: input.enquiryId, guestId: input.guestId, deletedAt: null },
      select: { id: true, stage: true, guest: { select: { gender: true, deletedAt: true } } },
    });
    if (!lead || lead.guest.deletedAt) throw new ApiError("NOT_FOUND", "That guest's lead was not found", 404);
    if (!BOOKABLE_STAGES.includes(lead.stage)) {
      throw new ApiError(
        "LEAD_NOT_BOOKED",
        "A room can be booked once the lead is at Doctor Consultation, Booking Confirmed or Converted.",
        409,
      );
    }
    enquiryId = lead.id;
    guestGender = lead.guest.gender;
  }

  const room = await prisma.room.findUnique({ where: { code: input.roomCode } });
  if (!room) throw new ApiError("NOT_FOUND", `No room ${input.roomCode}`, 404);
  // The room's state today says nothing about who slept in it last spring.
  if (!recordOnly && room.status !== "ready") {
    throw new ApiError("ROOM_NOT_READY", `Room ${room.code} is not available (${room.status}).`, 409);
  }

  const stay = await prisma.$transaction(async (tx) => {
    await assertRoomFree(tx, input.roomCode, checkIn, checkOut, { includeFinished: recordOnly });
    const double = input.occupancy === "double";
    const companion = double ? await resolveCompanion(tx, input.guestId, input) : null;
    const created = await tx.stay.create({
      data: {
        guestId: input.guestId,
        enquiryId,
        recordOnly,
        roomCode: input.roomCode,
        occupancy: input.occupancy,
        companionName: companion?.fullName ?? null,
        companionGuestId: companion?.guestId ?? null,
        companionGender: double ? input.companionGender || null : null,
        ...period,
        reference: input.reference?.trim() || "Direct",
        tentative: recordOnly ? false : input.tentative ?? false,
        pickupMode: !recordOnly && input.pickupMode === "tre" ? "tre" : "self",
        pickupAt: !recordOnly && input.pickupMode === "tre" ? optDate(input.pickupDate, input.pickupTime) : null,
        pickupLocation: !recordOnly && input.pickupMode === "tre" ? input.pickupLocation?.trim() || null : null,
        dropMode: !recordOnly && input.dropMode === "tre" ? "tre" : "self",
        dropAt: !recordOnly && input.dropMode === "tre" ? optDate(input.dropDate, input.dropTime) : null,
        dropLocation: !recordOnly && input.dropMode === "tre" ? input.dropLocation?.trim() || null : null,
        ratePerNightPaise: recordOnly ? 0 : input.ratePerNightPaise,
        discountPct: recordOnly ? 0 : input.discountPct ?? 0,
        extras: (recordOnly ? [] : parseExtras(input.extras ?? [])) as unknown as Prisma.InputJsonValue,
        note: input.note?.trim() || null,
        // A record is already over: checked out, and nothing for the client to be told.
        ...(recordOnly
          ? {
              status: "checked_out" as const,
              checkedInAt: checkIn,
              checkedOutAt: checkOut,
              guestArrivedAt: guestTimes.checkIn,
              guestLeftAt: guestTimes.checkOut,
              companionArrivedAt: companionTimes?.checkIn ?? null,
              companionLeftAt: companionTimes?.checkOut ?? null,
              notifiedRevision: 1,
            }
          : {}),
        createdBySub: actor.sub,
        createdByName: actor.name,
        changes: {
          create: {
            revision: 1,
            summary: [recordOnly ? "Past stay recorded" : "Booking created"],
            actorSub: actor.sub,
            actorName: actor.name,
          },
        },
      },
    });
    if (input.guestGender && !guestGender) {
      await tx.guest.update({ where: { id: input.guestId }, data: { gender: input.guestGender } });
    }
    return created;
  });

  if (!recordOnly && enquiryId) await syncLeadBooking(enquiryId, room.category, stay);
  await activity(actor, stay, recordOnly ? "stay_recorded" : "stay_booked", {
    room: input.roomCode,
    checkIn: stay.checkIn.toISOString(),
    checkOut: stay.checkOut.toISOString(),
  });
  // A past-stay record is an arrival that has already happened.
  if (recordOnly) await issueUhidsOnArrival([stay.guestId, stay.companionGuestId], stay.checkIn, actor);
  await mirrorStay(stay.id);
  return loadStay(stay.id);
}

// ── update ────────────────────────────────────────────────────────────────

export async function updateStay(id: string, patch: StayPatch, actor: Actor): Promise<StayRow> {
  const before = await loadStay(id);
  const recordOnly = before.recordOnly;
  // A past-stay record is a record: it stays correctable. A real booking is not
  // once it has finished.
  if (!recordOnly && (before.status === "cancelled" || before.status === "checked_out")) {
    throw new ApiError("STAY_CLOSED", "This stay is finished — it can no longer be edited.", 409);
  }

  const occupancy = patch.occupancy ?? before.occupancy;
  const guestWas = bookedFor(before, "guest");
  const guestTimes: Period = {
    checkIn: typed(patch.checkInDate, patch.checkInTime, guestWas.checkIn),
    checkOut: typed(patch.checkOutDate, patch.checkOutTime, guestWas.checkOut),
  };
  validateTimes(guestTimes.checkIn, guestTimes.checkOut);
  // A second guest who shared the first one's dates still does unless told
  // otherwise; one with dates of their own keeps them. Null puts them back
  // together.
  const companionWas = before.occupancy === "double" ? bookedFor(before, "companion") : guestWas;
  const companionTime = (date: string | null | undefined, time: string | null | undefined, was: Date, guestBefore: Date, guestNow: Date) => {
    if (date === null) return guestNow;
    if (date || time) return typed(date, time, was);
    return was.getTime() === guestBefore.getTime() ? guestNow : was;
  };
  const companionTimes: Period | null =
    occupancy === "double"
      ? {
          checkIn: companionTime(patch.companionCheckInDate, patch.companionCheckInTime, companionWas.checkIn, guestWas.checkIn, guestTimes.checkIn),
          checkOut: companionTime(patch.companionCheckOutDate, patch.companionCheckOutTime, companionWas.checkOut, guestWas.checkOut, guestTimes.checkOut),
        }
      : null;
  if (companionTimes) validateTimes(companionTimes.checkIn, companionTimes.checkOut, "Second guest: ");
  const period = roomPeriod(guestTimes, companionTimes);
  const { checkIn, checkOut } = period;
  if (recordOnly && checkOut.getTime() > Date.now()) {
    throw new ApiError("VALIDATION", "A past-stay record must already have ended.", 400);
  }
  if (before.status === "checked_in" && checkIn.getTime() !== before.checkIn.getTime()) {
    throw new ApiError("STAY_STARTED", "The guest has already checked in — the check-in time can't change.", 409);
  }

  const roomCode = patch.roomCode ?? before.roomCode;
  let category = before.room.category;
  if (roomCode !== before.roomCode) {
    const room = await prisma.room.findUnique({ where: { code: roomCode } });
    if (!room) throw new ApiError("NOT_FOUND", `No room ${roomCode}`, 404);
    if (!recordOnly && room.status !== "ready") throw new ApiError("ROOM_NOT_READY", `Room ${room.code} is not available (${room.status}).`, 409);
    category = room.category;
  }

  const nameAfter =
    occupancy === "double"
      ? patch.companionName !== undefined
        ? patch.companionName?.trim() || null
        : before.companionName
      : null;
  // A record may not know who the second guest was; a booking must.
  if (occupancy === "double" && !nameAfter && !patch.companionGuestId && !before.companionGuestId && !recordOnly) {
    throw new ApiError("VALIDATION", "Name the second guest for a double room", 400);
  }
  const pickupMode = recordOnly ? "self" : patch.pickupMode ?? before.pickupMode;
  const dropMode = recordOnly ? "self" : patch.dropMode ?? before.dropMode;

  // Re-resolve the second guest only when the form changed who it is — or when
  // the stay predates linked guests and still holds just a name.
  const companionChanged =
    occupancy === "double" &&
    (!!patch.companionGuestId ||
      !!patch.companionPhone?.trim() ||
      (patch.companionName !== undefined && nameAfter !== before.companionName) ||
      (!before.companionGuestId && !!nameAfter));

  const data: Prisma.StayUncheckedUpdateInput = {
    roomCode,
    occupancy,
    companionName: nameAfter,
    companionGender: occupancy === "double" ? (patch.companionGender !== undefined ? patch.companionGender || null : before.companionGender) : null,
    ...period,
    ...(occupancy === "double" ? {} : { companionArrivedAt: null, companionLeftAt: null }),
    // On a record the booked times are the only account of when they came.
    ...(recordOnly
      ? {
          checkedInAt: checkIn,
          checkedOutAt: checkOut,
          guestArrivedAt: guestTimes.checkIn,
          guestLeftAt: guestTimes.checkOut,
          companionArrivedAt: companionTimes?.checkIn ?? null,
          companionLeftAt: companionTimes?.checkOut ?? null,
        }
      : {}),
    reference: patch.reference !== undefined ? patch.reference?.trim() || "Direct" : before.reference,
    tentative: recordOnly ? false : patch.tentative ?? before.tentative,
    pickupMode,
    pickupAt:
      pickupMode === "tre"
        ? patch.pickupDate !== undefined
          ? optDate(patch.pickupDate, patch.pickupTime)
          : before.pickupAt
        : null,
    pickupLocation: pickupMode === "tre" ? (patch.pickupLocation !== undefined ? patch.pickupLocation?.trim() || null : before.pickupLocation) : null,
    dropMode,
    dropAt:
      dropMode === "tre"
        ? patch.dropDate !== undefined
          ? optDate(patch.dropDate, patch.dropTime)
          : before.dropAt
        : null,
    dropLocation: dropMode === "tre" ? (patch.dropLocation !== undefined ? patch.dropLocation?.trim() || null : before.dropLocation) : null,
    ratePerNightPaise: recordOnly ? 0 : patch.ratePerNightPaise ?? before.ratePerNightPaise,
    discountPct: recordOnly ? 0 : patch.discountPct ?? before.discountPct,
    extras: (recordOnly ? [] : patch.extras !== undefined ? parseExtras(patch.extras) : parseExtras(before.extras)) as unknown as Prisma.InputJsonValue,
    note: patch.note !== undefined ? patch.note?.trim() || null : before.note,
  };

  const after = await prisma.$transaction(async (tx) => {
    if (roomCode !== before.roomCode || checkIn.getTime() !== before.checkIn.getTime() || checkOut.getTime() !== before.checkOut.getTime()) {
      await assertRoomFree(tx, roomCode, checkIn, checkOut, { excludeStayId: id, includeFinished: recordOnly });
    }
    if (occupancy !== "double") {
      data.companionGuestId = null;
    } else if (companionChanged) {
      const companion = await resolveCompanion(tx, before.guestId, {
        companionGuestId: patch.companionGuestId,
        companionName: nameAfter,
        companionPhone: patch.companionPhone,
        companionGender: patch.companionGender,
      });
      data.companionGuestId = companion?.guestId ?? null;
      data.companionName = companion?.fullName ?? nameAfter;
    }
    const updated = await tx.stay.update({ where: { id }, data });
    // A record has no client to tell, so it keeps no revision trail.
    const summary = recordOnly ? [] : describeChanges(snapshotOf(before), snapshotOf(updated));
    if (summary.length) {
      const revision = updated.revision + 1;
      await tx.stay.update({ where: { id }, data: { revision } });
      await tx.stayChange.create({
        data: { stayId: id, revision, summary, actorSub: actor.sub, actorName: actor.name },
      });
      return { ...updated, revision, summary };
    }
    return { ...updated, summary: [] as string[] };
  });

  if (!recordOnly && after.enquiryId) await syncLeadBooking(after.enquiryId, category, after);
  await activity(actor, after, "stay_updated", { changes: after.summary });
  // A companion added to a past-stay record arrived with it.
  if (recordOnly) await issueUhidsOnArrival([after.guestId, after.companionGuestId], after.checkIn, actor);
  await mirrorStay(id);
  return loadStay(id);
}

// ── check in / out / cancel ───────────────────────────────────────────────

/** Saves what a check-in, check-out or correction settled on. */
async function applyTimes(stay: StayRow, plan: TimesPlan, actor: Actor, actionType: string, at?: Date) {
  if (!plan.ok) throw new ApiError("BAD_STATE", plan.error, 409);
  // Two people at the desk: only the first to press the button changes anything.
  const { count } = await prisma.stay.updateMany({ where: { id: stay.id, updatedAt: stay.updatedAt }, data: plan.data });
  if (!count) throw new ApiError("CONFLICT", "Somebody else has just changed this stay. Reload it and try again.", 409);
  await activity(actor, stay, actionType, {
    room: stay.roomCode,
    guests: plan.who.map((w) => (w === "guest" ? stay.guest.fullName : stay.companionName ?? "second guest")),
    ...(at ? { at: at.toISOString() } : {}),
  });
  await mirrorStay(stay.id);
}

/**
 * Checks in whoever is named (everybody still expected, if nobody is) at the
 * time they actually arrived.
 */
export async function checkInStay(id: string, actor: Actor, opts: { who?: Who[]; at?: Date } = {}): Promise<StayRow> {
  const stay = await loadStay(id);
  if (stay.room.status !== "ready") {
    throw new ApiError("ROOM_NOT_READY", `Room ${stay.roomCode} is marked ${stay.room.status} — fix that first.`, 409);
  }
  const at = opts.at ?? new Date();
  const plan = planCheckIn(stay, opts.who, at);
  await applyTimes(stay, plan, actor, "stay_checked_in", at);
  if (!plan.ok) return loadStay(id); // applyTimes has thrown
  await issueUhidsOnArrival(plan.who.map((w) => (w === "guest" ? stay.guestId : stay.companionGuestId)), at, actor);

  // The lead follows its guest: checking them in is what Converted means.
  const lead = !stay.enquiryId || !plan.who.includes("guest") ? null : await prisma.enquiry.findUnique({
    where: { id: stay.enquiryId },
    select: { id: true, stage: true, assignedToSub: true, referralCodeId: true, linkGroupId: true, guest: { select: { id: true, fullName: true } } },
  });
  if (lead && lead.stage !== "converted") {
    await prisma.enquiry.update({ where: { id: lead.id }, data: { stage: "converted", lastActivityAt: new Date() } });
    await applyStageTransition({
      enquiryId: lead.id,
      guestId: lead.guest.id,
      guestName: lead.guest.fullName,
      from: lead.stage,
      to: "converted",
      assignedToSub: lead.assignedToSub,
      referralCodeId: lead.referralCodeId,
      linkGroupId: lead.linkGroupId,
      actor,
    });
    if (affectsVisited(lead.stage, "converted")) await refreshGuestVisited(lead.guest.id);
    await syncEnquiryTags(lead.id).catch(() => null);
  }
  return loadStay(id);
}

export async function checkOutStay(id: string, actor: Actor, opts: { who?: Who[]; at?: Date } = {}): Promise<StayRow> {
  const stay = await loadStay(id);
  const at = opts.at ?? new Date();
  await applyTimes(stay, planCheckOut(stay, opts.who, at), actor, "stay_checked_out", at);
  return loadStay(id);
}

/** Puts right actual times recorded wrongly, or later than they happened. */
export async function correctStayTimes(id: string, changes: ActualTimes, actor: Actor): Promise<StayRow> {
  const stay = await loadStay(id);
  if (stay.recordOnly) throw new ApiError("RECORD_ONLY", "Change the dates on the record instead.", 409);
  await applyTimes(stay, planCorrection(stay, changes), actor, "stay_times_corrected");
  return loadStay(id);
}

export async function cancelStay(id: string, reason: string | null, actor: Actor): Promise<StayRow> {
  const stay = await loadStay(id);
  if (stay.status !== "booked") {
    throw new ApiError("BAD_STATE", "Only a stay that has not started can be cancelled. Check the guest out instead.", 409);
  }
  const revision = stay.revision + 1;
  await prisma.$transaction([
    prisma.stay.update({
      where: { id },
      data: { status: "cancelled", cancelledAt: new Date(), cancelReason: reason?.trim() || null, revision },
    }),
    prisma.stayChange.create({
      data: { stayId: id, revision, summary: ["Booking cancelled"], actorSub: actor.sub, actorName: actor.name },
    }),
  ]);
  await activity(actor, stay, "stay_cancelled", { room: stay.roomCode, reason: reason?.trim() || null });
  await mirrorStay(id);
  return loadStay(id);
}

// ── payments ──────────────────────────────────────────────────────────────

export async function addPayment(
  stayId: string,
  input: { amountPaise: number; paidDate: string; method: string; reference?: string | null; note?: string | null },
  actor: Actor,
): Promise<StayRow> {
  if (!Number.isInteger(input.amountPaise) || input.amountPaise <= 0) {
    throw new ApiError("VALIDATION", "Enter an amount greater than zero", 400);
  }
  const stay = await loadStay(stayId);
  if (stay.recordOnly) throw new ApiError("RECORD_ONLY", "This is a past-stay record — it has no billing.", 409);
  if (stay.status === "cancelled") throw new ApiError("STAY_CLOSED", "This booking is cancelled.", 409);
  const revision = stay.revision + 1;
  await prisma.$transaction([
    prisma.stayPayment.create({
      data: {
        stayId,
        amountPaise: input.amountPaise,
        paidAt: fromIst(input.paidDate, "12:00"),
        method: input.method.trim() || "Other",
        reference: input.reference?.trim() || null,
        note: input.note?.trim() || null,
        recordedBySub: actor.sub,
        recordedByName: actor.name,
      },
    }),
    prisma.stay.update({ where: { id: stayId }, data: { revision } }),
    prisma.stayChange.create({
      data: { stayId, revision, summary: [`Payment of ${inr(input.amountPaise)} received`], actorSub: actor.sub, actorName: actor.name },
    }),
  ]);
  await activity(actor, stay, "stay_payment", { amountPaise: input.amountPaise, method: input.method });
  return loadStay(stayId);
}

export async function removePayment(stayId: string, paymentId: string, actor: Actor): Promise<StayRow> {
  const stay = await loadStay(stayId);
  const payment = stay.payments.find((p) => p.id === paymentId);
  if (!payment) throw new ApiError("NOT_FOUND", "Payment not found", 404);
  const revision = stay.revision + 1;
  await prisma.$transaction([
    prisma.stayPayment.delete({ where: { id: paymentId } }),
    prisma.stay.update({ where: { id: stayId }, data: { revision } }),
    prisma.stayChange.create({
      data: { stayId, revision, summary: [`A payment of ${inr(payment.amountPaise)} was removed`], actorSub: actor.sub, actorName: actor.name },
    }),
  ]);
  await activity(actor, stay, "stay_payment_removed", { amountPaise: payment.amountPaise });
  return loadStay(stayId);
}

// ── invoice ───────────────────────────────────────────────────────────────

export function totalsFor(stay: StayRow, gstRatePct: number): InvoiceTotals {
  return computeInvoice({
    nights: nightsBetween(stay.checkIn, stay.checkOut),
    ratePerNightPaise: stay.ratePerNightPaise,
    discountPct: stay.discountPct,
    extras: parseExtras(stay.extras),
    gstRatePct,
    paidPaise: stay.payments.reduce((sum, p) => sum + p.amountPaise, 0),
  });
}

export async function getBillingSettings() {
  return prisma.billingSettings.upsert({ where: { id: "default" }, create: { id: "default" }, update: {} });
}

/**
 * The invoice number is allocated once, the first time an invoice is made for
 * the stay, and never changes — so an updated invoice is the same invoice,
 * not a second one. The counter restarts each April.
 */
export async function ensureInvoiceNumber(stayId: string): Promise<{ number: string; issuedAt: Date }> {
  const existing = await prisma.stay.findUnique({ where: { id: stayId }, select: { invoiceNumber: true, invoiceIssuedAt: true } });
  if (!existing) throw new ApiError("NOT_FOUND", "Stay not found", 404);
  if (existing.invoiceNumber && existing.invoiceIssuedAt) {
    return { number: existing.invoiceNumber, issuedAt: existing.invoiceIssuedAt };
  }
  return prisma.$transaction(async (tx) => {
    // Re-check inside the transaction: two people pressing the button at once.
    const again = await tx.stay.findUnique({ where: { id: stayId }, select: { invoiceNumber: true, invoiceIssuedAt: true } });
    if (again?.invoiceNumber && again.invoiceIssuedAt) return { number: again.invoiceNumber, issuedAt: again.invoiceIssuedAt };

    await tx.billingSettings.upsert({ where: { id: "default" }, create: { id: "default" }, update: {} });
    await tx.$queryRaw`SELECT "id" FROM "BillingSettings" WHERE "id" = 'default' FOR UPDATE`;
    const settings = await tx.billingSettings.findUniqueOrThrow({ where: { id: "default" } });
    const now = new Date();
    const fy = financialYear(now);
    const seq = settings.invoiceSeqFy === fy ? settings.invoiceSeq + 1 : 1;
    await tx.billingSettings.update({ where: { id: "default" }, data: { invoiceSeqFy: fy, invoiceSeq: seq } });
    const number = formatInvoiceNumber(settings.invoicePrefix, fy, seq);
    await tx.stay.update({ where: { id: stayId }, data: { invoiceNumber: number, invoiceIssuedAt: now } });
    return { number, issuedAt: now };
  });
}

export async function buildInvoice(stayId: string): Promise<{ doc: InvoiceDocument; pdf: Buffer; stay: StayRow }> {
  const stay = await loadStay(stayId);
  // Before an invoice number is allocated: a record must not use one up.
  if (stay.recordOnly) throw new ApiError("RECORD_ONLY", "This is a past-stay record — no invoice is issued for it.", 409);
  const settings = await getBillingSettings();
  const { number, issuedAt } = await ensureInvoiceNumber(stayId);
  const totals = totalsFor(stay, settings.gstRatePct);
  const doc: InvoiceDocument = {
    number,
    issuedAt,
    seller: {
      legalName: settings.legalName || "Trē Wellness",
      addressLines: settings.addressLines,
      gstin: settings.gstin,
      stateName: settings.stateName,
      sacCode: settings.sacCode,
      gstRatePct: settings.gstRatePct,
      bankDetails: settings.bankDetails,
      footerNote: settings.footerNote,
    },
    buyer: { name: stay.guest.fullName, email: stay.guest.email, phone: stay.guest.phone, city: stay.guest.city },
    stay: {
      roomCode: stay.roomCode,
      roomCategory: stay.room.category === "premium" ? "Deluxe / Premium" : "Executive",
      occupancy: stay.occupancy === "double" ? "Double" : "Single",
      companionName: stay.companionName,
      checkIn: stay.checkIn,
      checkOut: stay.checkOut,
      nights: nightsBetween(stay.checkIn, stay.checkOut),
    },
    totals,
    payments: stay.payments.map((p) => ({ paidAt: p.paidAt, method: p.method, amountPaise: p.amountPaise, reference: p.reference })),
  };
  return { doc, pdf: await renderInvoicePdf(doc), stay };
}

// ── emailing the client ───────────────────────────────────────────────────

export type NotificationKind = "confirmation" | "update" | "cancellation";

const esc = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] ?? c);

const when = (d: Date) =>
  d.toLocaleString("en-IN", { timeZone: "Asia/Kolkata", weekday: "short", day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit", hour12: true });

export function composeStayEmail(args: {
  kind: NotificationKind;
  guestName: string;
  stay: StayRow;
  totals: InvoiceTotals;
  invoiceNumber: string;
  changes: string[];
}): { subject: string; text: string; html: string } {
  const { kind, stay, totals, invoiceNumber, changes } = args;
  const first = args.guestName.trim().split(/\s+/)[0] || "Guest";
  const nights = nightsBetween(stay.checkIn, stay.checkOut);
  const category = stay.room.category === "premium" ? "Deluxe / Premium" : "Executive";

  const subject =
    kind === "confirmation"
      ? `Your stay at Trē Wellness is confirmed — invoice ${invoiceNumber}`
      : kind === "cancellation"
        ? "Your booking at Trē Wellness has been cancelled"
        : `An update to your stay at Trē Wellness — invoice ${invoiceNumber}`;

  const intro =
    kind === "confirmation"
      ? "Thank you for choosing Trē Wellness. Your booking is confirmed — the details are below, and your invoice is attached."
      : kind === "cancellation"
        ? "As discussed, your booking has been cancelled. The details of the cancelled booking are below."
        : "We have made changes to your booking. What changed:";

  const rows: [string, string][] = [
    ["Room", `${category}${stay.occupancy === "double" ? " (double occupancy)" : " (single occupancy)"}`],
    ["Check-in", when(stay.checkIn)],
    ["Check-out", when(stay.checkOut)],
    ["Nights", String(nights)],
  ];
  if (stay.occupancy === "double" && (stay.guestCheckIn || stay.guestCheckOut || stay.companionCheckIn || stay.companionCheckOut)) {
    for (const who of peopleOf(stay)) {
      const booked = bookedFor(stay, who);
      rows.push([who === "guest" ? stay.guest.fullName : stay.companionName ?? "Second guest", `${when(booked.checkIn)} to ${when(booked.checkOut)}`]);
    }
  }
  if (stay.tentative && kind !== "cancellation") rows.push(["Dates", "Tentative — we will confirm with you"]);
  if (stay.pickupMode === "tre") rows.push(["Pickup", `${stay.pickupAt ? when(stay.pickupAt) : "Time to be confirmed"}${stay.pickupLocation ? ` from ${stay.pickupLocation}` : ""}`]);
  if (stay.dropMode === "tre") rows.push(["Drop", `${stay.dropAt ? when(stay.dropAt) : "Time to be confirmed"}${stay.dropLocation ? ` to ${stay.dropLocation}` : ""}`]);
  if (kind !== "cancellation") {
    rows.push(["Invoice total", inr(totals.totalPaise)]);
    rows.push(["Received", inr(totals.paidPaise)]);
    rows.push(["Balance due", inr(totals.balancePaise)]);
  }

  const attach = kind === "cancellation" ? "" : `\nThe ${kind === "update" ? "updated " : ""}invoice (${invoiceNumber}) is attached as a PDF.\n`;
  const text = [
    `Dear ${first},`,
    "",
    intro,
    ...(kind === "update" ? ["", ...changes.map((c) => `  - ${c}`)] : []),
    "",
    ...rows.map(([k, v]) => `${k}: ${v}`),
    attach,
    "If anything here looks wrong, just reply to this email.",
    "",
    "Warm regards,",
    "Trē Wellness",
  ].join("\n");

  const html = `<div style="font-family:Arial,Helvetica,sans-serif;font-size:14px;color:#1c2925;line-height:1.5">
<p>Dear ${esc(first)},</p>
<p>${esc(intro)}</p>
${kind === "update" ? `<ul>${changes.map((c) => `<li>${esc(c)}</li>`).join("")}</ul>` : ""}
<table style="border-collapse:collapse;margin:12px 0">${rows
    .map(([k, v]) => `<tr><td style="padding:3px 16px 3px 0;color:#77817b">${esc(k)}</td><td style="padding:3px 0"><strong>${esc(v)}</strong></td></tr>`)
    .join("")}</table>
${kind === "cancellation" ? "" : `<p>The ${kind === "update" ? "updated " : ""}invoice (${esc(invoiceNumber)}) is attached as a PDF.</p>`}
<p>If anything here looks wrong, just reply to this email.</p>
<p>Warm regards,<br>Trē Wellness</p></div>`;

  return { subject, text, html };
}

/**
 * Emails the client about this stay. Only ever called from a button: nothing
 * in the app sends this on its own. What it sends depends on where the stay
 * is — the first mail is a confirmation, later ones list what changed since
 * the last, and a cancelled stay gets a cancellation note.
 */
export async function sendStayEmail(stayId: string, actor: Actor): Promise<{ kind: NotificationKind; to: string; subject: string }> {
  const stay = await loadStay(stayId);
  if (stay.recordOnly) throw new ApiError("RECORD_ONLY", "This is a past-stay record — the client is never emailed about it.", 409);
  const lead = stay.enquiryId ? await prisma.enquiry.findUnique({ where: { id: stay.enquiryId }, select: { stage: true } }) : null;
  if (!lead || !EMAIL_STAGES.includes(lead.stage)) {
    throw new ApiError("LEAD_NOT_BOOKED", "The lead must be at Booking Confirmed or later before the client is emailed.", 409);
  }
  const to = stay.guest.email;
  if (!to) throw new ApiError("NO_EMAIL", "This guest has no email address on file.", 400);
  const mailbox = getMailbox("sales");
  if (!mailbox || !mailbox.configured) throw new ApiError("NO_MAILBOX", "The sales mailbox is not configured.", 400);

  const previous = await prisma.stayNotification.count({ where: { stayId } });
  const kind: NotificationKind = stay.status === "cancelled" ? "cancellation" : previous === 0 ? "confirmation" : "update";
  if (kind !== "confirmation" && stay.notifiedRevision >= stay.revision) {
    throw new ApiError("NOTHING_NEW", "The client already has the latest version — there is nothing new to send.", 409);
  }

  const { pdf, doc } = await buildInvoice(stayId);
  const changeRows = await prisma.stayChange.findMany({
    where: { stayId, revision: { gt: stay.notifiedRevision } },
    orderBy: { revision: "asc" },
  });
  const changes = changeRows.flatMap((c) => c.summary).filter((c) => c !== "Booking created");
  const mail = composeStayEmail({ kind, guestName: stay.guest.fullName, stay, totals: doc.totals, invoiceNumber: doc.number, changes });

  const filename = `Invoice-${doc.number.replace(/\//g, "-")}.pdf`;
  const attachments = kind === "cancellation" ? undefined : [{ filename, content: pdf, contentType: "application/pdf" }];
  const base = {
    guestId: stay.guestId,
    enquiryId: stay.enquiryId,
    mailboxId: mailbox.id,
    channel: "email" as const,
    direction: "outbound" as const,
    subject: mail.subject,
    body: mail.text,
    bodyHtml: mail.html,
    fromEmail: mailbox.address,
    toEmail: to,
    attachmentNames: attachments ? [filename] : [],
  };

  let messageId: string | null = null;
  try {
    const res = await sendEmail(mailbox, { to, subject: mail.subject, text: mail.text, html: mail.html, attachments });
    messageId = res.messageId;
    await prisma.message.create({ data: { ...base, messageId, status: "sent" } });
  } catch (err) {
    logger.error({ err, stayId }, "stay email failed");
    await prisma.message
      .create({ data: { ...base, status: "failed", errorDetail: err instanceof Error ? err.message.slice(0, 500) : "send failed" } })
      .catch(() => null);
    throw new ApiError("SEND_FAILED", "The email could not be sent. Nothing was marked as sent — try again.", 502);
  }

  await prisma.$transaction([
    prisma.stayNotification.create({
      data: { stayId, kind, revision: stay.revision, toEmail: to, subject: mail.subject, messageId, changes, sentBySub: actor.sub, sentByName: actor.name },
    }),
    prisma.stay.update({ where: { id: stayId }, data: { notifiedRevision: stay.revision, lastNotifiedAt: new Date() } }),
  ]);
  await activity(actor, stay, "stay_emailed", { kind, to });
  if (stay.enquiryId) await prisma.enquiry.update({ where: { id: stay.enquiryId }, data: { lastActivityAt: new Date() } }).catch(() => null);
  return { kind, to, subject: mail.subject };
}

// ── reading ───────────────────────────────────────────────────────────────

export interface StayPersonDTO {
  who: Who;
  guestId: string | null;
  name: string;
  gender: string | null;
  checkIn: string;
  checkOut: string;
  nights: number;
  arrivedAt: string | null;
  leftAt: string | null;
}

function peopleDTO(stay: StayRow): StayPersonDTO[] {
  return peopleOf(stay).map((who) => {
    const main = who === "guest";
    const booked = bookedFor(stay, who);
    return {
      who,
      guestId: main ? stay.guestId : stay.companionGuestId,
      name: main ? stay.guest.fullName : stay.companionName ?? stay.companionGuest?.fullName ?? "Second guest",
      gender: main ? stay.guest.gender : stay.companionGuest?.gender ?? stay.companionGender,
      checkIn: booked.checkIn.toISOString(),
      checkOut: booked.checkOut.toISOString(),
      nights: nightsBetween(booked.checkIn, booked.checkOut),
      arrivedAt: (main ? stay.guestArrivedAt : stay.companionArrivedAt)?.toISOString() ?? null,
      leftAt: (main ? stay.guestLeftAt : stay.companionLeftAt)?.toISOString() ?? null,
    };
  });
}

export interface StayDTO {
  id: string;
  guestId: string;
  guestName: string;
  guestPhone: string | null;
  guestEmail: string | null;
  /** Null on a past-stay record. */
  enquiryId: string | null;
  /** A past stay entered as a record: no invoice, payments or emails. */
  recordOnly: boolean;
  roomCode: string;
  roomCategory: RoomCategory;
  occupancy: "single" | "double";
  companionName: string | null;
  /** The second guest's own guest record. */
  companionGuestId: string | null;
  /** The room's booked period. */
  checkIn: string;
  checkOut: string;
  nights: number;
  /** Each person's own booked and actual times. */
  people: StayPersonDTO[];
  reference: string;
  tentative: boolean;
  pickupMode: "self" | "tre";
  pickupAt: string | null;
  pickupLocation: string | null;
  dropMode: "self" | "tre";
  dropAt: string | null;
  dropLocation: string | null;
  ratePerNightPaise: number;
  discountPct: number;
  extras: ExtraLine[];
  note: string | null;
  status: "booked" | "checked_in" | "checked_out" | "cancelled";
  invoiceNumber: string | null;
  totalPaise: number;
  paidPaise: number;
  balancePaise: number;
  paymentState: "pending" | "partial" | "paid" | "complimentary";
  payments: { id: string; amountPaise: number; paidAt: string; method: string; reference: string | null }[];
  revision: number;
  notifiedRevision: number;
  /** True when the client has not been told about the latest version. */
  unsent: boolean;
  lastNotifiedAt: string | null;
  createdAt: string;
  /** Why a manager (not an admin) can't delete this stay — null when they can. */
  deleteBlocker: string | null;
}

export function toStayDTO(stay: StayRow, gstRatePct: number): StayDTO {
  const t = totalsFor(stay, gstRatePct);
  return {
    id: stay.id,
    guestId: stay.guestId,
    guestName: stay.guest.fullName,
    guestPhone: stay.guest.phone,
    guestEmail: stay.guest.email,
    enquiryId: stay.enquiryId,
    recordOnly: stay.recordOnly,
    roomCode: stay.roomCode,
    roomCategory: stay.room.category,
    occupancy: stay.occupancy,
    companionName: stay.companionName,
    companionGuestId: stay.companionGuestId,
    checkIn: stay.checkIn.toISOString(),
    checkOut: stay.checkOut.toISOString(),
    nights: nightsBetween(stay.checkIn, stay.checkOut),
    people: peopleDTO(stay),
    reference: stay.reference,
    tentative: stay.tentative,
    pickupMode: stay.pickupMode,
    pickupAt: stay.pickupAt?.toISOString() ?? null,
    pickupLocation: stay.pickupLocation,
    dropMode: stay.dropMode,
    dropAt: stay.dropAt?.toISOString() ?? null,
    dropLocation: stay.dropLocation,
    ratePerNightPaise: stay.ratePerNightPaise,
    discountPct: stay.discountPct,
    extras: parseExtras(stay.extras),
    note: stay.note,
    status: stay.status,
    invoiceNumber: stay.invoiceNumber,
    totalPaise: t.totalPaise,
    paidPaise: t.paidPaise,
    balancePaise: t.balancePaise,
    paymentState: t.state,
    payments: stay.payments.map((p) => ({
      id: p.id,
      amountPaise: p.amountPaise,
      paidAt: p.paidAt.toISOString(),
      method: p.method,
      reference: p.reference,
    })),
    revision: stay.revision,
    notifiedRevision: stay.notifiedRevision,
    unsent: stay.notifiedRevision < stay.revision,
    lastNotifiedAt: stay.lastNotifiedAt?.toISOString() ?? null,
    createdAt: stay.createdAt.toISOString(),
    deleteBlocker: blockerOf(stay),
  };
}

function blockerOf(stay: StayRow): string | null {
  return deleteBlocker({
    recordOnly: stay.recordOnly,
    status: stay.status,
    invoiceNumber: stay.invoiceNumber,
    paymentCount: stay.payments.length,
    emailed: stay.lastNotifiedAt !== null,
  });
}

// ── delete ────────────────────────────────────────────────────────────────

/**
 * Removes a stay outright. A manager may remove a test booking or a mistaken
 * record; one that has been invoiced, paid, emailed or checked in is the books,
 * and only an admin may (see deleteBlocker).
 */
export async function deleteStay(id: string, actor: Actor, mayDeleteAnything: boolean): Promise<void> {
  const stay = await loadStay(id);
  const blocker = blockerOf(stay);
  if (blocker && !mayDeleteAnything) {
    throw new ApiError("FORBIDDEN", `${blocker} Only an admin can delete it.`, 403);
  }
  // Before the delete, which would otherwise only unhook them from the booking.
  await releaseStayVisits(id);
  await prisma.stay.delete({ where: { id } }); // payments, changes and notifications go with it
  await activity(actor, stay, "stay_deleted", {
    room: stay.roomCode,
    checkIn: stay.checkIn.toISOString(),
    checkOut: stay.checkOut.toISOString(),
    guest: stay.guest.fullName,
    recordOnly: stay.recordOnly,
    status: stay.status,
    invoiceNumber: stay.invoiceNumber,
    payments: stay.payments.length,
  });
  // The lead's own booking summary should stop describing a stay that is gone.
  if (stay.enquiryId && !stay.recordOnly) {
    const remaining = await prisma.stay.count({ where: { enquiryId: stay.enquiryId, status: { in: ["booked", "checked_in"] } } });
    await prisma.enquiry
      .update({ where: { id: stay.enquiryId }, data: { roomCount: Math.max(1, remaining), lastActivityAt: new Date() } })
      .catch(() => null);
  }
}

// ── a guest's stays ───────────────────────────────────────────────────────

export interface GuestStayDTO {
  id: string;
  roomCode: string;
  roomCategory: RoomCategory;
  checkIn: string;
  checkOut: string;
  nights: number;
  status: "booked" | "checked_in" | "checked_out" | "cancelled";
  tentative: boolean;
  recordOnly: boolean;
  /** Was this person the one booking, or the second guest in the room? */
  role: "guest" | "companion";
  /** The other person in the room: the second guest, or who they came with. */
  withName: string | null;
  withGuestId: string | null;
}

/** Every stay a guest was part of — booked in their own name or as the second guest. */
export async function staysForGuest(guestId: string): Promise<GuestStayDTO[]> {
  const rows = await prisma.stay.findMany({
    where: { OR: [{ guestId }, { companionGuestId: guestId }] },
    include: { room: { select: { category: true } }, guest: { select: { id: true, fullName: true } } },
    orderBy: { checkIn: "desc" },
    take: 100,
  });
  return rows.map((s) => {
    const mine = s.guestId === guestId;
    const booked = bookedFor(s, mine ? "guest" : "companion");
    return {
      id: s.id,
      roomCode: s.roomCode,
      roomCategory: s.room.category,
      checkIn: booked.checkIn.toISOString(),
      checkOut: booked.checkOut.toISOString(),
      nights: nightsBetween(booked.checkIn, booked.checkOut),
      status: s.status,
      tentative: s.tentative,
      recordOnly: s.recordOnly,
      role: mine ? ("guest" as const) : ("companion" as const),
      withName: mine ? s.companionName : s.guest.fullName,
      withGuestId: mine ? s.companionGuestId : s.guest.id,
    };
  });
}

export { stayInclude, loadStay };
