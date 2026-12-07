/**
 * Keeping Visit History in step with room bookings.
 *
 * Every booking has one visit row per person in the room. Where the front
 * office's guest list already has a row for that person and arrival, the
 * booking takes it over rather than adding a second one, and remembers what it
 * said (beforeStay) so cancelling or deleting the booking puts it back. A row
 * the booking made itself goes when the booking does.
 *
 * The booking owns the dates, nights, occupancy and room of its rows. Names,
 * notes and the like are the list's own and are not overwritten once somebody
 * has corrected them.
 *
 * Planning is pure; only syncStayVisits and releaseStayVisits touch the
 * database.
 */
import { Prisma, type RoomCategory, type StayStatus, type VisitPaymentType, type VisitRecord } from "@prisma/client";
import { prisma } from "./prisma";
import { logger } from "./logger";
import { computeInvoice, istDate, nightsBetween, type ExtraLine } from "./stay-billing";
import { nameKey } from "./stay-people";
import { bookedFor } from "./stay-times";

export type StayRole = "guest" | "companion";

export interface MirrorPerson {
  role: StayRole;
  guestId: string | null;
  name: string;
  phone: string | null;
  email: string | null;
  dateOfBirth: Date | null;
  /** Their own booked times, where they differ from the room's. */
  booked?: { checkIn: Date; checkOut: Date };
}

export interface MirrorStay {
  id: string;
  status: StayStatus;
  recordOnly: boolean;
  occupancy: "single" | "double";
  checkIn: Date;
  checkOut: Date;
  roomCode: string;
  roomCategory: RoomCategory;
  ratePerNightPaise: number;
  discountPct: number;
  extras: ExtraLine[];
  people: MirrorPerson[];
}

export type MirrorAction =
  | { kind: "create"; data: Prisma.VisitRecordUncheckedCreateInput }
  | { kind: "update"; id: string; data: Prisma.VisitRecordUncheckedUpdateInput }
  | { kind: "delete"; id: string };

/** "cancelled": the guest is not coming. "removed": the booking, or this person's place on it, is gone. */
export type ReleaseReason = "cancelled" | "removed";

const BOOKING_KEY = "stay:";
const DAY_MS = 86_400_000;

const dayDate = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
const isoDay = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);

/** A row a booking added, which the guest list never had. */
export function isBookingOnly(row: Pick<VisitRecord, "sourceKey" | "staySheetRow" | "paidSheetRow">): boolean {
  return row.sourceKey.startsWith(BOOKING_KEY) && !row.staySheetRow && !row.paidSheetRow;
}

const datesOf = (stay: MirrorStay, p: MirrorPerson) => p.booked ?? stay;

/** What the booking says about one person's visit. */
function bookingFields(stay: MirrorStay, p: MirrorPerson) {
  const { checkIn, checkOut } = datesOf(stay, p);
  return {
    arrivalDate: dayDate(istDate(checkIn)),
    departureDate: dayDate(istDate(checkOut)),
    nights: nightsBetween(checkIn, checkOut),
    dayVisit: false,
    didNotArrive: false,
    occupancy: stay.occupancy,
    roomCode: stay.roomCode,
    roomCategory: stay.roomCategory,
  };
}

/** Paid or complimentary, as far as a booking can say. A past-stay record has no money on it. */
export function bookedPayment(stay: MirrorStay): VisitPaymentType {
  if (stay.recordOnly) return "unknown";
  const { totalPaise } = computeInvoice({
    nights: nightsBetween(stay.checkIn, stay.checkOut),
    ratePerNightPaise: stay.ratePerNightPaise,
    discountPct: stay.discountPct,
    extras: stay.extras,
    gstRatePct: 0,
    paidPaise: 0,
  });
  return totalPaise > 0 ? "paid" : "complimentary";
}

function ageAt(dateOfBirth: Date | null, on: Date): number | null {
  if (!dateOfBirth) return null;
  const age = Math.floor((on.getTime() - dateOfBirth.getTime()) / (365.25 * DAY_MS));
  return age >= 1 && age <= 110 ? age : null;
}

/** The parts of a row that come from the guest, for rows the booking made. */
function personFields(stay: MirrorStay, p: MirrorPerson) {
  return {
    guestId: p.guestId,
    matchedBy: p.guestId ? "booking" : null,
    guestName: p.name,
    phone: p.phone,
    email: p.email,
    age: ageAt(p.dateOfBirth, datesOf(stay, p).checkIn),
    paymentType: bookedPayment(stay),
  };
}

/**
 * The row of the guest list that is this person's visit, if it has one: same
 * guest (or, where the row is not linked to anybody, the same name) arriving
 * within a day of the booking.
 */
export function matchVisitRow<T extends Pick<VisitRecord, "guestId" | "guestName" | "phone" | "arrivalDate">>(
  person: Pick<MirrorPerson, "guestId" | "name" | "phone">,
  arrival: string,
  candidates: T[],
): T | null {
  const apart = (row: T) => (row.arrivalDate ? Math.abs(row.arrivalDate.getTime() - dayDate(arrival).getTime()) / DAY_MS : Infinity);
  const name = nameKey(person.name);
  const samePhone = (row: T) => !!row.phone && row.phone === person.phone;
  const fits = candidates.filter((row) => {
    if (apart(row) > 1) return false;
    if (row.guestId) return row.guestId === person.guestId;
    const other = nameKey(row.guestName);
    if (!name || !other) return false;
    if (other === name) return !row.phone || !person.phone || samePhone(row);
    return samePhone(row) && other.split(" ")[0] === name.split(" ")[0];
  });
  return fits.sort((a, b) => apart(a) - apart(b))[0] ?? null;
}

interface Snapshot {
  arrivalDate: string | null;
  departureDate: string | null;
  nights: number | null;
  dayVisit: boolean;
  didNotArrive: boolean;
  occupancy: string | null;
  roomCode: string | null;
  roomCategory: RoomCategory | null;
  guestId: string | null;
  matchedBy: string | null;
  issues: string[];
}

export function snapshotRow(row: VisitRecord): Snapshot {
  return {
    arrivalDate: isoDay(row.arrivalDate),
    departureDate: isoDay(row.departureDate),
    nights: row.nights,
    dayVisit: row.dayVisit,
    didNotArrive: row.didNotArrive,
    occupancy: row.occupancy,
    roomCode: row.roomCode,
    roomCategory: row.roomCategory,
    guestId: row.guestId,
    matchedBy: row.matchedBy,
    issues: row.issues,
  };
}

/** A note for a list row the booking disagrees with, so the old figures are not lost from sight. */
function disagreement(row: VisitRecord, booked: ReturnType<typeof bookingFields>): string | null {
  const differs =
    isoDay(row.arrivalDate) !== isoDay(booked.arrivalDate) ||
    (row.departureDate !== null && isoDay(row.departureDate) !== isoDay(booked.departureDate)) ||
    (row.nights !== null && row.nights !== booked.nights) ||
    (row.occupancy !== null && row.occupancy !== booked.occupancy);
  if (!differs) return null;
  const was = [
    `${isoDay(row.arrivalDate) ?? "no arrival"} to ${isoDay(row.departureDate) ?? "no departure"}`,
    row.nights !== null ? `${row.nights} night${row.nights === 1 ? "" : "s"}` : null,
    row.occupancy,
  ].filter(Boolean);
  return `dates and occupancy now follow the room booking; the list had ${was.join(", ")}`;
}

/** Take a row off a booking. */
export function planRelease(row: VisitRecord, why: ReleaseReason): MirrorAction {
  if (isBookingOnly(row)) return { kind: "delete", id: row.id };
  const before = row.beforeStay as unknown as Snapshot | null;
  const restored = before
    ? {
        ...before,
        arrivalDate: before.arrivalDate ? dayDate(before.arrivalDate) : null,
        departureDate: before.departureDate ? dayDate(before.departureDate) : null,
      }
    : null;
  const issues = restored?.issues ?? row.issues;
  return {
    kind: "update",
    id: row.id,
    data: {
      ...restored,
      stayId: null,
      stayRole: null,
      beforeStay: Prisma.DbNull,
      ...(why === "cancelled" ? { didNotArrive: true, issues: [...issues, "the room booking was cancelled"] } : {}),
    },
  };
}

/**
 * What has to change for the list to say what this booking says. `linked` are
 * the rows already on the booking; `candidates` are rows on no booking that
 * arrive around the same day.
 */
export function planStayVisits(stay: MirrorStay, linked: VisitRecord[], candidates: VisitRecord[]): MirrorAction[] {
  if (stay.status === "cancelled") return linked.map((row) => planRelease(row, "cancelled"));

  const actions: MirrorAction[] = [];
  const kept = new Map<StayRole, VisitRecord>();

  for (const row of linked) {
    const p = stay.people.find((x) => x.role === row.stayRole);
    // The place on the booking is gone, or somebody else has it now.
    if (!p || (row.guestId && p.guestId && row.guestId !== p.guestId)) actions.push(planRelease(row, "removed"));
    else kept.set(p.role, row);
  }

  const taken = new Set<string>();
  for (const p of stay.people) {
    const booked = bookingFields(stay, p);
    const arrival = istDate(datesOf(stay, p).checkIn);
    const row = kept.get(p.role);
    if (row) {
      const own = isBookingOnly(row) && !row.editedAt ? personFields(stay, p) : !row.guestId && p.guestId ? { guestId: p.guestId, matchedBy: "booking" } : {};
      actions.push({ kind: "update", id: row.id, data: { ...booked, ...own } });
      continue;
    }
    const found = matchVisitRow(p, arrival, candidates.filter((c) => !taken.has(c.id)));
    if (found) {
      taken.add(found.id);
      const note = disagreement(found, booked);
      actions.push({
        kind: "update",
        id: found.id,
        data: {
          ...booked,
          stayId: stay.id,
          stayRole: p.role,
          beforeStay: snapshotRow(found) as unknown as Prisma.InputJsonValue,
          guestId: found.guestId ?? p.guestId,
          matchedBy: found.guestId ? found.matchedBy : p.guestId ? "booking" : null,
          ...(note ? { issues: [...found.issues, note] } : {}),
        },
      });
      continue;
    }
    actions.push({
      kind: "create",
      data: {
        sourceKey: `${BOOKING_KEY}${stay.id}:${p.role}${p.guestId ? `:${p.guestId}` : ""}`,
        stayId: stay.id,
        stayRole: p.role,
        partyKey: stay.people.length > 1 ? `${BOOKING_KEY}${stay.id}` : null,
        ...booked,
        ...personFields(stay, p),
      },
    });
  }
  return actions;
}

// ── database ──────────────────────────────────────────────────────────────

const person = { select: { id: true, fullName: true, phone: true, email: true, dateOfBirth: true } } as const;

async function loadMirrorStay(db: Prisma.TransactionClient, stayId: string): Promise<MirrorStay | null> {
  const s = await db.stay.findUnique({
    where: { id: stayId },
    include: { guest: person, companionGuest: person, room: { select: { category: true } } },
  });
  if (!s) return null;
  const of = (role: StayRole, g: NonNullable<typeof s.companionGuest>): MirrorPerson => ({
    role,
    guestId: g.id,
    name: g.fullName,
    phone: g.phone,
    email: g.email,
    dateOfBirth: g.dateOfBirth,
  });
  const people = [{ ...of("guest", s.guest), booked: bookedFor(s, "guest") }];
  if (s.occupancy === "double") {
    const booked = bookedFor(s, "companion");
    if (s.companionGuest) people.push({ ...of("companion", s.companionGuest), booked });
    // A stay from before second guests had records of their own holds a name.
    else if (s.companionName?.trim()) {
      people.push({ role: "companion", guestId: null, name: s.companionName.trim(), phone: null, email: null, dateOfBirth: null, booked });
    }
  }
  return {
    id: s.id,
    status: s.status,
    recordOnly: s.recordOnly,
    occupancy: s.occupancy,
    checkIn: s.checkIn,
    checkOut: s.checkOut,
    roomCode: s.roomCode,
    roomCategory: s.room.category,
    ratePerNightPaise: s.ratePerNightPaise,
    discountPct: s.discountPct,
    extras: Array.isArray(s.extras) ? (s.extras as unknown as ExtraLine[]) : [],
    people,
  };
}

/** What syncStayVisits would do, without doing it. */
export async function previewStayVisits(db: Prisma.TransactionClient, stayId: string): Promise<MirrorAction[]> {
  const stay = await loadMirrorStay(db, stayId);
  if (!stay) return [];
  const linked = await db.visitRecord.findMany({ where: { stayId } });
  const arrivals = stay.people.map((p) => dayDate(istDate(datesOf(stay, p).checkIn)).getTime());
  const candidates = await db.visitRecord.findMany({
    where: { stayId: null, arrivalDate: { gte: new Date(Math.min(...arrivals) - DAY_MS), lte: new Date(Math.max(...arrivals) + DAY_MS) } },
    orderBy: { sourceKey: "asc" },
  });
  return planStayVisits(stay, linked, candidates);
}

async function apply(db: Prisma.TransactionClient, actions: MirrorAction[]) {
  // Removals first: they free the (booking, place) pair a new row may need.
  const order = { delete: 0, update: 1, create: 2 };
  const releasing = (a: MirrorAction) => (a.kind === "update" && a.data.stayId === null ? 0 : order[a.kind]);
  for (const a of [...actions].sort((x, y) => releasing(x) - releasing(y))) {
    if (a.kind === "delete") await db.visitRecord.delete({ where: { id: a.id } });
    else if (a.kind === "update") await db.visitRecord.update({ where: { id: a.id }, data: a.data });
    else await db.visitRecord.create({ data: a.data });
  }
}

/** Bring the visit rows of one booking up to date. Safe to run again. */
export async function syncStayVisits(stayId: string): Promise<void> {
  await prisma.$transaction(async (tx) => apply(tx, await previewStayVisits(tx, stayId)));
}

/**
 * The same, after a booking has been saved. The booking stands whether or not
 * this works, so a failure is logged for scripts/sync-stay-visits.ts to mend
 * rather than reported as a failed booking.
 */
export async function mirrorStay(stayId: string): Promise<void> {
  try {
    await syncStayVisits(stayId);
  } catch (err) {
    logger.error({ err, stayId }, "visit history was not updated from a room booking");
  }
}

/** Take a booking's rows off it before it is deleted. */
export async function releaseStayVisits(stayId: string): Promise<void> {
  await prisma.$transaction(async (tx) => {
    const linked = await tx.visitRecord.findMany({ where: { stayId } });
    await apply(tx, linked.map((row) => planRelease(row, "removed")));
  });
}
