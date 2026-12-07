import { z } from "zod";
import { cardGender } from "./form-person";

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use a date like 2026-11-20");
const time = z.string().regex(/^\d{2}:\d{2}$/, "Use a time like 14:00");
/** Saved as the card keeps it. Blank clears; a spelling nobody can read changes nothing. */
const gender = z
  .string()
  .trim()
  .max(40)
  .nullish()
  .transform((v) => (v ? cardGender(v) : v));

const paise = z.number().int().min(0).max(100_000_000_00);

export const extraLineSchema = z.object({
  description: z.string().trim().min(1).max(120),
  /** Per unit. */
  amountPaise: z.number().int().min(-100_000_000_00).max(100_000_000_00),
  /** Units — the number of nights for a per-night charge. Omitted means 1. */
  quantity: z.number().int().min(1).max(366).optional(),
});

const stayFields = {
  roomCode: z.string().trim().min(1).max(8),
  occupancy: z.enum(["single", "double"]),
  companionName: z.string().trim().max(120).nullish(),
  companionGender: gender,
  /** An existing guest as the second occupant. Without it the name makes a new
   *  guest record (or finds one by phone, when a phone is given). */
  companionGuestId: z.string().uuid().nullish(),
  companionPhone: z.string().trim().max(32).nullish(),
  checkInDate: date,
  checkInTime: time,
  checkOutDate: date,
  checkOutTime: time,
  /** The second guest's own booked times; null puts them with the first's. */
  companionCheckInDate: date.nullish(),
  companionCheckInTime: time.nullish(),
  companionCheckOutDate: date.nullish(),
  companionCheckOutTime: time.nullish(),
  reference: z.string().trim().max(60).nullish(),
  tentative: z.boolean().optional(),
  pickupMode: z.enum(["self", "tre"]).optional(),
  pickupDate: date.nullish(),
  pickupTime: time.nullish(),
  pickupLocation: z.string().trim().max(200).nullish(),
  dropMode: z.enum(["self", "tre"]).optional(),
  dropDate: date.nullish(),
  dropTime: time.nullish(),
  dropLocation: z.string().trim().max(200).nullish(),
  ratePerNightPaise: paise,
  discountPct: z
    .number()
    .min(0, "A discount can't be below 0%")
    .max(100, "A discount can't be more than 100%")
    .multipleOf(0.01, "Use at most two decimals for the discount")
    .optional(),
  extras: z.array(extraLineSchema).max(20).optional(),
  note: z.string().trim().max(500).nullish(),
};

export const createStaySchema = z
  .object({
    guestId: z.string().uuid(),
    /** Required for a booking; a past-stay record needs no lead. */
    enquiryId: z.string().uuid().nullish(),
    /** A past stay entered as a record: no invoice, no payments, no emails. */
    recordOnly: z.boolean().optional(),
    guestGender: gender,
    ...stayFields,
  })
  .refine((v) => v.recordOnly || !!v.enquiryId, { message: "A booking needs the guest's lead", path: ["enquiryId"] });

export const patchStaySchema = z.object(stayFields).partial();

const instant = z.object({ date, time });
const who = z.enum(["guest", "companion"]);

export const stayActionSchema = z.object({
  action: z.enum(["check_in", "check_out", "correct_times", "cancel"]),
  reason: z.string().trim().max(300).nullish(),
  /** Whom to check in or out; everybody it applies to when left out. */
  who: z.array(who).max(2).optional(),
  /** When it actually happened (IST); now when left out. */
  at: instant.optional(),
  /** For correct_times: the recorded times to put right. */
  times: z
    .object({
      guestArrivedAt: instant.optional(),
      guestLeftAt: instant.optional(),
      companionArrivedAt: instant.optional(),
      companionLeftAt: instant.optional(),
    })
    .strict()
    .optional(),
});

export const paymentSchema = z.object({
  amountPaise: z.number().int().min(1).max(100_000_000_00),
  paidDate: date,
  method: z.string().trim().min(1).max(40),
  reference: z.string().trim().max(80).nullish(),
  note: z.string().trim().max(200).nullish(),
});

export const roomPatchSchema = z.object({
  status: z.enum(["ready", "blocked", "maintenance", "notready"]).optional(),
  note: z.string().trim().max(300).nullish(),
  hkNote: z.string().trim().max(300).nullish(),
});

export const billingSettingsSchema = z.object({
  legalName: z.string().trim().max(160),
  addressLines: z.string().trim().max(400),
  gstin: z.string().trim().max(20),
  stateName: z.string().trim().max(60),
  sacCode: z.string().trim().max(12),
  gstRatePct: z.number().int().min(0).max(28),
  bankDetails: z.string().trim().max(600),
  invoicePrefix: z.string().trim().min(1).max(12),
  footerNote: z.string().trim().max(400),
});
