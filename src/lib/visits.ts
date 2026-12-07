/**
 * Visit history as the screens show it — the rows imported from the retreat's
 * guest-list spreadsheet (see lib/guest-list-sheet.ts), and those mirrored
 * from room bookings (lib/stay-visits.ts).
 *
 * The sheet's free-text columns ("Additional details") hold candid remarks
 * about individual guests, so they reach only those who see the org-wide
 * numbers (visits.export), not everyone who can open a lead.
 */
import type { Prisma, RoomCategory, StayStatus, VisitRecord } from "@prisma/client";
import { visitPerson, type CardPerson, type Gender } from "./visit-person";

export interface VisitDTO {
  id: string;
  guestId: string | null;
  guestName: string;
  phone: string | null;
  email: string | null;
  nationality: string | null;
  /** yyyy-mm-dd */
  arrivalDate: string | null;
  departureDate: string | null;
  nights: number | null;
  dayVisit: boolean;
  didNotArrive: boolean;
  occupancy: string | null;
  roomCode: string | null;
  roomCategory: RoomCategory | null;
  /** The room booking this row mirrors, if it is on one. */
  booking: { status: StayStatus; recordOnly: boolean } | null;
  /** Who last corrected the row in the CRM. */
  editedByName: string | null;
  paymentType: VisitRecord["paymentType"];
  /** The age on the row, as listed or typed. */
  age: number | null;
  gender: Gender | null;
  /** The age to show: worked out from the date of birth where there is one. */
  shownAge: number | null;
  ageFromBirth: boolean;
  /** The age is the one stated on the pre-arrival form. */
  ageFromForm: boolean;
  issues: string[];
  /** Null when this user may not see them. */
  details: Record<string, string> | null;
  /** Where it is on the spreadsheet, for checking a flagged row. */
  sheetRows: string;
}

export const PAYMENT_LABELS: Record<VisitRecord["paymentType"], string> = {
  paid: "Paid",
  complimentary: "Complimentary",
  gift_voucher: "Gift voucher",
  unknown: "Not stated",
};

export const ROOM_CATEGORY_LABELS: Record<RoomCategory, string> = {
  premium: "Deluxe / Premium",
  executive: "Executive",
};

export const GENDER_LABELS: Record<Gender, string> = { male: "Male", female: "Female" };

export type VisitCard = CardPerson;

/** What a query must bring along for toVisitDTO. */
export const VISIT_INCLUDE = {
  stay: { select: { status: true, recordOnly: true } },
  guest: { select: { fullName: true, gender: true, dateOfBirth: true, formAge: true, formAgeOn: true } },
} as const satisfies Prisma.VisitRecordInclude;

export function toVisitDTO(
  v: VisitRecord & { stay?: { status: StayStatus; recordOnly: boolean } | null; guest?: VisitCard | null },
  withDetails: boolean,
): VisitDTO {
  const person = visitPerson(v, v.guest);
  const day = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);
  return {
    id: v.id,
    guestId: v.guestId,
    guestName: v.guestName,
    phone: v.phone,
    email: v.email,
    nationality: v.nationality,
    arrivalDate: day(v.arrivalDate),
    departureDate: day(v.departureDate),
    nights: v.nights,
    dayVisit: v.dayVisit,
    didNotArrive: v.didNotArrive,
    occupancy: v.occupancy,
    roomCode: v.roomCode,
    roomCategory: v.roomCategory,
    booking: v.stay && v.stay.status !== "cancelled" ? { status: v.stay.status, recordOnly: v.stay.recordOnly } : null,
    editedByName: v.editedByName,
    paymentType: v.paymentType,
    age: v.age,
    gender: person.gender,
    shownAge: person.age,
    ageFromBirth: person.ageFromBirth,
    ageFromForm: !!person.ageFromForm,
    issues: v.issues,
    details: withDetails ? ((v.details ?? {}) as Record<string, string>) : null,
    sheetRows: [v.staySheetRow && `STAY row ${v.staySheetRow}`, v.paidSheetRow && `PAID STAY row ${v.paidSheetRow}`].filter(Boolean).join(", "),
  };
}

export interface VisitFilters {
  q?: string;
  /** yyyy-mm */
  month?: string;
  payment?: string;
  link?: string;
  flagged?: boolean;
}

export function visitWhere(f: VisitFilters): Prisma.VisitRecordWhereInput {
  const where: Prisma.VisitRecordWhereInput = {};
  const q = f.q?.trim();
  if (q) {
    where.OR = [
      { guestName: { contains: q, mode: "insensitive" } },
      { phone: { contains: q.replace(/[\s-]/g, "") } },
      { email: { contains: q, mode: "insensitive" } },
      { guest: { uhid: { contains: q, mode: "insensitive" } } },
      { roomCode: { equals: q.toUpperCase() } },
    ];
  }
  const month = f.month?.match(/^(\d{4})-(0[1-9]|1[0-2])$/);
  if (month) {
    const [y, m] = [Number(month[1]), Number(month[2])];
    where.arrivalDate = { gte: new Date(Date.UTC(y, m - 1, 1)), lt: new Date(Date.UTC(y, m, 1)) };
  }
  if (f.payment && f.payment in PAYMENT_LABELS) where.paymentType = f.payment as VisitRecord["paymentType"];
  if (f.link === "linked") where.guestId = { not: null };
  if (f.link === "unlinked") where.guestId = null;
  if (f.flagged) where.issues = { isEmpty: false };
  return where;
}
