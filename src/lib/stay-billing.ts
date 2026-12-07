/**
 * The arithmetic and wording of a stay, with no database in it.
 *
 * Everything the invoice, the room board and the "what changed" email say
 * comes from here, so the same stay can never be priced two ways. Money is in
 * paise; dates are instants, read and written in IST because that is when the
 * front desk means "check-in at 2 pm".
 */

import type { EnquiryStage } from "@prisma/client";

const IST_OFFSET_MIN = 330; // UTC+5:30, no daylight saving

export interface ExtraLine {
  description: string;
  /** Per unit. */
  amountPaise: number;
  /** How many units — the number of nights for a per-night charge. Absent
   *  means 1, which is also how lines written before quantities read. */
  quantity?: number;
}

export function quantityOf(e: Pick<ExtraLine, "quantity">): number {
  return Number.isInteger(e.quantity) && (e.quantity as number) >= 1 ? (e.quantity as number) : 1;
}

/** What one extra line adds to the invoice. */
export function extraLineTotal(e: ExtraLine): number {
  return e.amountPaise * quantityOf(e);
}

/** Complimentary = a stay with nothing to pay. */
export type PaymentState = "pending" | "partial" | "paid" | "complimentary";

/** Front desk's usual hour: guests arrive around 9 am and the policy is 24 hours. */
export const DEFAULT_CHECK_TIME = "09:00";

// ── IST dates ─────────────────────────────────────────────────────────────

/** "2026-11-20" for the IST calendar day this instant falls on. */
export function istDate(d: Date): string {
  const ist = new Date(d.getTime() + IST_OFFSET_MIN * 60_000);
  return ist.toISOString().slice(0, 10);
}

/** "14:00" — the IST wall-clock time of this instant. */
export function istTime(d: Date): string {
  const ist = new Date(d.getTime() + IST_OFFSET_MIN * 60_000);
  return ist.toISOString().slice(11, 16);
}

/** The instant for an IST date ("2026-11-20") and time ("14:00"). */
export function fromIst(date: string, time: string): Date {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  const t = /^(\d{2}):(\d{2})$/.exec(time);
  if (!m || !t) throw new Error(`bad IST date/time: ${date} ${time}`);
  const utc = Date.UTC(+m[1], +m[2] - 1, +m[3], +t[1], +t[2]) - IST_OFFSET_MIN * 60_000;
  return new Date(utc);
}

/** Midnight IST that starts the given IST calendar day. */
function istDayStart(date: string): Date {
  return fromIst(date, "00:00");
}

/** Add whole days to an IST calendar date string. */
export function addIstDays(date: string, days: number): string {
  const d = istDayStart(date);
  return istDate(new Date(d.getTime() + days * 86_400_000));
}

/**
 * Nights billed: calendar nights between the two IST dates, never fewer than
 * one. Check-in at 2 pm and check-out at 11 am the next day is one night, not
 * 21 hours; an early-morning check-out on the same date still bills one.
 */
export function nightsBetween(checkIn: Date, checkOut: Date): number {
  const a = istDayStart(istDate(checkIn)).getTime();
  const b = istDayStart(istDate(checkOut)).getTime();
  return Math.max(1, Math.round((b - a) / 86_400_000));
}

/** The Indian financial year an instant falls in: "2026-27" for Nov 2026. */
export function financialYear(d: Date): string {
  const [y, m] = istDate(d).split("-").map(Number);
  const start = m >= 4 ? y : y - 1;
  return `${start}-${String((start + 1) % 100).padStart(2, "0")}`;
}

export function formatInvoiceNumber(prefix: string, fy: string, seq: number): string {
  return `${prefix.trim() || "INV"}/${fy}/${String(seq).padStart(4, "0")}`;
}

// ── Money ─────────────────────────────────────────────────────────────────

export interface InvoiceInput {
  nights: number;
  ratePerNightPaise: number;
  /** Percent of room + extras, 0–100. */
  discountPct: number;
  extras: ExtraLine[];
  gstRatePct: number;
  paidPaise: number;
}

export interface InvoiceLine {
  description: string;
  quantity: number | null;
  ratePaise: number | null;
  amountPaise: number;
}

export interface InvoiceTotals {
  lines: InvoiceLine[];
  /** Room + extras − discount: what tax is charged on. */
  taxablePaise: number;
  taxPaise: number;
  totalPaise: number;
  paidPaise: number;
  balancePaise: number;
  state: PaymentState;
}

export function computeInvoice(i: InvoiceInput): InvoiceTotals {
  const roomPaise = i.nights * i.ratePerNightPaise;
  const extrasPaise = i.extras.reduce((sum, e) => sum + extraLineTotal(e), 0);
  const discountPct = Math.min(Math.max(0, i.discountPct), 100);
  const discount = Math.max(0, Math.round(((roomPaise + extrasPaise) * discountPct) / 100));
  const taxablePaise = roomPaise + extrasPaise - discount;
  const taxPaise = Math.round((taxablePaise * Math.max(0, i.gstRatePct)) / 100);
  const totalPaise = taxablePaise + taxPaise;
  const paidPaise = Math.max(0, i.paidPaise);
  const lines: InvoiceLine[] = [
    { description: i.ratePerNightPaise === 0 ? "Accommodation (complimentary)" : "Accommodation", quantity: i.nights, ratePaise: i.ratePerNightPaise, amountPaise: roomPaise },
    ...i.extras.map((e) => {
      const q = quantityOf(e);
      return q > 1
        ? { description: e.description, quantity: q, ratePaise: e.amountPaise, amountPaise: e.amountPaise * q }
        : { description: e.description, quantity: null, ratePaise: null, amountPaise: e.amountPaise };
    }),
  ];
  if (discount > 0) lines.push({ description: `Discount (${discountPct}%)`, quantity: null, ratePaise: null, amountPaise: -discount });
  return {
    lines,
    taxablePaise,
    taxPaise,
    totalPaise,
    paidPaise,
    balancePaise: Math.max(0, totalPaise - paidPaise),
    state: paymentState(totalPaise, paidPaise),
  };
}

export function paymentState(totalPaise: number, paidPaise: number): PaymentState {
  if (totalPaise <= 0 && paidPaise <= 0) return "complimentary";
  if (paidPaise <= 0) return "pending";
  return paidPaise >= totalPaise ? "paid" : "partial";
}

export const PAYMENT_STATE_LABELS: Record<PaymentState, string> = {
  pending: "Payment pending",
  partial: "Part paid",
  paid: "Paid in full",
  complimentary: "Complimentary",
};

/** Paise as "INR 12,345.50" — a font-safe spelling, the PDF's standard font has no ₹. */
export function inr(paise: number): string {
  const sign = paise < 0 ? "-" : "";
  const abs = Math.abs(paise);
  const rupees = Math.floor(abs / 100);
  const rest = String(abs % 100).padStart(2, "0");
  return `${sign}INR ${rupees.toLocaleString("en-IN")}.${rest}`;
}

// ── Where a booking stands against the calendar ───────────────────────────

export type BookingPhase =
  /** Arrival is still ahead. */
  | "upcoming"
  /** The arrival time has passed and nobody has checked the guest in yet. */
  | "due"
  /** The whole stay is behind us and the guest was never checked in. */
  | "lapsed";

/**
 * Where a not-yet-checked-in booking stands. The board used to call every
 * booked stay "Next arrival" — which read oddly for a booking whose dates were
 * weeks ago. Only meaningful for status "booked"; a stay that is checked in,
 * out or cancelled has a status of its own.
 */
export function bookingPhase(s: { checkIn: Date; checkOut: Date }, now: Date): BookingPhase {
  if (s.checkOut.getTime() <= now.getTime()) return "lapsed";
  if (s.checkIn.getTime() <= now.getTime()) return "due";
  return "upcoming";
}

export const BOOKING_PHASE_LABELS: Record<BookingPhase, { heading: string; card: string }> = {
  upcoming: { heading: "Next arrival", card: "Upcoming stay" },
  due: { heading: "Arrival due — not checked in", card: "Arrival due" },
  lapsed: { heading: "Past booking — never checked in", card: "Past booking" },
};

// ── Deleting a stay ───────────────────────────────────────────────────────

/**
 * Why an ordinary manager may not delete this stay — null when they may.
 * A test booking or a mistaken record is theirs to remove; anything a guest has
 * been invoiced for, paid towards, emailed about or checked in to is the books,
 * and only an admin may take it out.
 */
export function deleteBlocker(s: {
  recordOnly: boolean;
  status: "booked" | "checked_in" | "checked_out" | "cancelled";
  invoiceNumber: string | null;
  paymentCount: number;
  emailed: boolean;
}): string | null {
  if (s.recordOnly) return null;
  if (s.invoiceNumber) return "An invoice number was issued for this stay.";
  if (s.paymentCount > 0) return "Payments are recorded against this stay.";
  if (s.emailed) return "The client was emailed about this stay.";
  if (s.status === "checked_in" || s.status === "checked_out") return "The guest has checked in.";
  return null;
}

// ── Overlap ───────────────────────────────────────────────────────────────

/** Two stays clash when they share any moment; back-to-back (out = in) does not. */
export function overlaps(a: { checkIn: Date; checkOut: Date }, b: { checkIn: Date; checkOut: Date }): boolean {
  return a.checkIn < b.checkOut && b.checkIn < a.checkOut;
}

// ── What changed, in words ────────────────────────────────────────────────

export interface StaySnapshot {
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
  extras: ExtraLine[];
  /** Each person's booked times; companion is null for a single room. */
  guest?: { checkIn: Date; checkOut: Date };
  companion?: { checkIn: Date; checkOut: Date } | null;
}

const dateTimeIst = (d: Date) =>
  d.toLocaleString("en-IN", {
    timeZone: "Asia/Kolkata",
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  });

const maybeDateTime = (d: Date | null) => (d ? dateTimeIst(d) : "not set");

/**
 * The client-visible differences between two versions of a stay, as plain
 * sentences. Empty when nothing the client would notice changed — which is
 * how the caller knows not to bump the revision (a front-desk note edit is not
 * news to the guest).
 */
export function describeChanges(before: StaySnapshot, after: StaySnapshot): string[] {
  const out: string[] = [];
  if (before.roomCode !== after.roomCode) out.push(`Room changed from ${before.roomCode} to ${after.roomCode}`);
  if (before.checkIn.getTime() !== after.checkIn.getTime())
    out.push(`Check-in changed from ${dateTimeIst(before.checkIn)} to ${dateTimeIst(after.checkIn)}`);
  if (before.checkOut.getTime() !== after.checkOut.getTime())
    out.push(`Check-out changed from ${dateTimeIst(before.checkOut)} to ${dateTimeIst(after.checkOut)}`);
  // A person's own dates can change while the room's period stays as it was.
  const moved = (a?: { checkIn: Date; checkOut: Date } | null, b?: { checkIn: Date; checkOut: Date } | null) =>
    !!a && !!b && (a.checkIn.getTime() !== b.checkIn.getTime() || a.checkOut.getTime() !== b.checkOut.getTime());
  const roomMoved = before.checkIn.getTime() !== after.checkIn.getTime() || before.checkOut.getTime() !== after.checkOut.getTime();
  for (const [was, now, whose] of [
    [before.guest, after.guest, "Your own dates"],
    [before.companion, after.companion, "The second guest's dates"],
  ] as const) {
    const apart = !!now && (now.checkIn.getTime() !== after.checkIn.getTime() || now.checkOut.getTime() !== after.checkOut.getTime());
    if (moved(was, now) && (apart || !roomMoved)) out.push(`${whose} are now ${dateTimeIst(now!.checkIn)} to ${dateTimeIst(now!.checkOut)}`);
  }
  if (before.occupancy !== after.occupancy) out.push(`Occupancy changed from ${before.occupancy} to ${after.occupancy}`);
  if ((before.companionName ?? "") !== (after.companionName ?? ""))
    out.push(after.companionName ? `Staying with: ${after.companionName}` : "Companion removed");
  if (before.tentative !== after.tentative)
    out.push(after.tentative ? "Dates are now tentative" : "Dates are now confirmed");
  if (
    before.pickupMode !== after.pickupMode ||
    (after.pickupMode === "tre" &&
      (before.pickupAt?.getTime() !== after.pickupAt?.getTime() || (before.pickupLocation ?? "") !== (after.pickupLocation ?? "")))
  ) {
    out.push(
      after.pickupMode === "tre"
        ? `Pickup arranged: ${maybeDateTime(after.pickupAt)}${after.pickupLocation ? ` from ${after.pickupLocation}` : ""}`
        : "Pickup: you will make your own way",
    );
  }
  if (
    before.dropMode !== after.dropMode ||
    (after.dropMode === "tre" &&
      (before.dropAt?.getTime() !== after.dropAt?.getTime() || (before.dropLocation ?? "") !== (after.dropLocation ?? "")))
  ) {
    out.push(
      after.dropMode === "tre"
        ? `Drop arranged: ${maybeDateTime(after.dropAt)}${after.dropLocation ? ` to ${after.dropLocation}` : ""}`
        : "Drop: you will make your own way",
    );
  }
  if (
    before.ratePerNightPaise !== after.ratePerNightPaise ||
    before.discountPct !== after.discountPct ||
    JSON.stringify(before.extras) !== JSON.stringify(after.extras)
  ) {
    out.push("Charges on the invoice have been updated");
  }
  return out;
}

// ── Movement report ───────────────────────────────────────────────────────

export type MovementKind = "stay" | "today" | "tomorrow" | "thismonth" | "nextmonth" | "tentative" | "confirmed";

export const MOVEMENT_LABELS: Record<MovementKind, string> = {
  stay: "Staying now",
  today: "Arriving today",
  tomorrow: "Arriving tomorrow",
  thismonth: "Arriving this month",
  nextmonth: "Arriving next month",
  tentative: "Arrivals — tentative",
  confirmed: "Arrivals — confirmed",
};

export interface MovementStay {
  status: "booked" | "checked_in" | "checked_out" | "cancelled";
  checkIn: Date;
  tentative: boolean;
  /** Booked arrivals of those still to be checked in, where that is known per
   *  person (lib/stay-times.ts). Without it, a booked stay's own check-in. */
  pending?: Date[];
}

/** Does this stay belong in the given movement group right now? */
export function inMovement(kind: MovementKind, s: MovementStay, now: Date): boolean {
  if (s.status === "cancelled" || s.status === "checked_out") return false;
  const today = istDate(now);
  const arrivals = (s.pending ?? (s.status === "booked" ? [s.checkIn] : [])).map(istDate);
  const arriving = (test: (day: string) => boolean) => arrivals.some(test);
  switch (kind) {
    case "stay":
      return s.status === "checked_in";
    case "today":
      return arriving((day) => day === today);
    case "tomorrow":
      return arriving((day) => day === addIstDays(today, 1));
    case "thismonth":
      return arriving((day) => day.slice(0, 7) === today.slice(0, 7));
    case "nextmonth": {
      const [y, m] = today.split("-").map(Number);
      const next = m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, "0")}`;
      return arriving((day) => day.slice(0, 7) === next);
    }
    case "tentative":
      return s.status === "booked" && s.tentative;
    case "confirmed":
      return s.status === "booked" && !s.tentative;
  }
}

/** The stages a room may be booked from: Doctor Consultation, Booking Confirmed and Converted. */
export const BOOKABLE_STAGES: EnquiryStage[] = ["doctor_consultation", "booking_confirmed", "converted"];

/** The stages from which the client may be emailed about a booking. Booking from
 *  Doctor Consultation does not change this: the client hears once it is confirmed. */
export const EMAIL_STAGES: EnquiryStage[] = ["booking_confirmed", "converted"];
