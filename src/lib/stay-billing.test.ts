import { describe, expect, it } from "vitest";
import {
  addIstDays,
  computeInvoice,
  describeChanges,
  financialYear,
  formatInvoiceNumber,
  fromIst,
  inMovement,
  inr,
  istDate,
  istTime,
  nightsBetween,
  overlaps,
  paymentState,
  bookingPhase,
  extraLineTotal,
  DEFAULT_CHECK_TIME,
  BOOKABLE_STAGES,
  EMAIL_STAGES,
  type StaySnapshot,
} from "./stay-billing";

describe("IST dates", () => {
  it("round-trips a date and time", () => {
    const d = fromIst("2026-11-20", "14:00");
    expect(d.toISOString()).toBe("2026-11-20T08:30:00.000Z");
    expect(istDate(d)).toBe("2026-11-20");
    expect(istTime(d)).toBe("14:00");
  });

  it("puts 01:00 IST on the previous UTC day but the right IST day", () => {
    const d = fromIst("2026-11-20", "01:00");
    expect(d.toISOString()).toBe("2026-11-19T19:30:00.000Z");
    expect(istDate(d)).toBe("2026-11-20");
  });

  it("adds days across a month end", () => {
    expect(addIstDays("2026-11-30", 1)).toBe("2026-12-01");
    expect(addIstDays("2026-03-01", -1)).toBe("2026-02-28");
  });

  it("rejects nonsense", () => {
    expect(() => fromIst("20/11/2026", "14:00")).toThrow();
  });
});

describe("nightsBetween", () => {
  it("counts calendar nights, not hours", () => {
    expect(nightsBetween(fromIst("2026-11-20", "14:00"), fromIst("2026-11-21", "11:00"))).toBe(1);
    expect(nightsBetween(fromIst("2026-11-20", "14:00"), fromIst("2026-11-25", "11:00"))).toBe(5);
  });

  it("bills at least one night", () => {
    expect(nightsBetween(fromIst("2026-11-20", "06:00"), fromIst("2026-11-20", "11:00"))).toBe(1);
  });
});

describe("financial year and invoice number", () => {
  it("runs April to March", () => {
    expect(financialYear(fromIst("2026-11-20", "10:00"))).toBe("2026-27");
    expect(financialYear(fromIst("2027-03-31", "23:30"))).toBe("2026-27");
    expect(financialYear(fromIst("2027-04-01", "00:30"))).toBe("2027-28");
  });

  it("formats with padding", () => {
    expect(formatInvoiceNumber("TRE", "2026-27", 7)).toBe("TRE/2026-27/0007");
    expect(formatInvoiceNumber(" ", "2026-27", 12)).toBe("INV/2026-27/0012");
  });
});

describe("computeInvoice", () => {
  const base = { nights: 5, ratePerNightPaise: 800_000, discountPct: 0, extras: [], gstRatePct: 12, paidPaise: 0 };

  it("prices nights × rate, adds GST, and owes it all when nothing is paid", () => {
    const t = computeInvoice(base);
    expect(t.taxablePaise).toBe(4_000_000);
    expect(t.taxPaise).toBe(480_000);
    expect(t.totalPaise).toBe(4_480_000);
    expect(t.balancePaise).toBe(4_480_000);
    expect(t.state).toBe("pending");
  });

  it("takes the discount off before tax", () => {
    const t = computeInvoice({ ...base, discountPct: 12.5 });
    expect(t.taxablePaise).toBe(3_500_000);
    expect(t.taxPaise).toBe(420_000);
    expect(t.lines.at(-1)).toMatchObject({ description: "Discount (12.5%)", amountPaise: -500_000 });
  });

  it("takes the percentage off the extra lines too", () => {
    const t = computeInvoice({ ...base, discountPct: 10, extras: [{ description: "Airport pickup", amountPaise: 200_000 }] });
    expect(t.taxablePaise).toBe(3_780_000);
    expect(t.lines.at(-1)).toMatchObject({ description: "Discount (10%)", amountPaise: -420_000 });
  });

  it("rounds a discount to whole paise", () => {
    const t = computeInvoice({ ...base, nights: 1, ratePerNightPaise: 100_001, discountPct: 33.33 });
    expect(t.taxablePaise).toBe(100_001 - 33_330);
  });

  it("includes extra lines in the taxable amount", () => {
    const t = computeInvoice({ ...base, extras: [{ description: "Airport pickup", amountPaise: 200_000 }] });
    expect(t.taxablePaise).toBe(4_200_000);
    expect(t.lines[1].description).toBe("Airport pickup");
  });

  it("caps a discount at what there is to discount", () => {
    const t = computeInvoice({ ...base, discountPct: 250 });
    expect(t.taxablePaise).toBe(0);
    expect(t.totalPaise).toBe(0);
  });

  it("tracks part and full payment", () => {
    const part = computeInvoice({ ...base, paidPaise: 1_000_000 });
    expect(part.state).toBe("partial");
    expect(part.balancePaise).toBe(3_480_000);
    const full = computeInvoice({ ...base, paidPaise: 4_480_000 });
    expect(full.state).toBe("paid");
    expect(full.balancePaise).toBe(0);
  });

  it("does not report a negative balance for an overpayment", () => {
    expect(computeInvoice({ ...base, paidPaise: 9_000_000 }).balancePaise).toBe(0);
  });

  it("rounds tax to the nearest paisa", () => {
    const t = computeInvoice({ ...base, nights: 1, ratePerNightPaise: 333_33, gstRatePct: 12 });
    expect(t.taxPaise).toBe(Math.round(33333 * 0.12));
  });

  it("paymentState calls a stay with nothing to pay complimentary", () => {
    expect(paymentState(0, 0)).toBe("complimentary");
    expect(paymentState(100, 0)).toBe("pending");
  });

  it("prices a ₹0 night as a complimentary stay", () => {
    const t = computeInvoice({ ...base, ratePerNightPaise: 0 });
    expect(t.totalPaise).toBe(0);
    expect(t.balancePaise).toBe(0);
    expect(t.state).toBe("complimentary");
    expect(t.lines[0]).toMatchObject({ description: "Accommodation (complimentary)", amountPaise: 0 });
  });

  it("charges only the extras on a complimentary room", () => {
    const t = computeInvoice({ ...base, ratePerNightPaise: 0, extras: [{ description: "Meals", amountPaise: 100_000, quantity: 5 }] });
    expect(t.taxablePaise).toBe(500_000);
    expect(t.state).toBe("pending");
  });

  it("multiplies an extra line by its quantity and shows qty × rate", () => {
    const attendant = { description: "Attendant", amountPaise: 150_000, quantity: 5 };
    expect(extraLineTotal(attendant)).toBe(750_000);
    const t = computeInvoice({ ...base, extras: [attendant] });
    expect(t.taxablePaise).toBe(4_000_000 + 750_000);
    expect(t.lines[1]).toMatchObject({ description: "Attendant", quantity: 5, ratePaise: 150_000, amountPaise: 750_000 });
  });

  it("reads a line with no quantity, or a bad one, as one unit", () => {
    expect(extraLineTotal({ description: "Pickup", amountPaise: 200_000 })).toBe(200_000);
    expect(extraLineTotal({ description: "Pickup", amountPaise: 200_000, quantity: 0 })).toBe(200_000);
    expect(extraLineTotal({ description: "Pickup", amountPaise: 200_000, quantity: 2.5 })).toBe(200_000);
    const t = computeInvoice({ ...base, extras: [{ description: "Pickup", amountPaise: 200_000, quantity: 1 }] });
    expect(t.lines[1]).toMatchObject({ quantity: null, ratePaise: null, amountPaise: 200_000 });
  });
});

describe("bookingPhase", () => {
  const stay = { checkIn: fromIst("2026-10-23", "10:20"), checkOut: fromIst("2026-11-26", "12:40") };
  it("is upcoming before the arrival time", () => {
    expect(bookingPhase(stay, fromIst("2026-10-22", "09:00"))).toBe("upcoming");
  });
  it("is due once the arrival time has passed with the guest not checked in", () => {
    expect(bookingPhase(stay, fromIst("2026-10-23", "10:20"))).toBe("due");
    expect(bookingPhase(stay, fromIst("2026-11-26", "12:39"))).toBe("due");
  });
  it("is lapsed once the whole stay is behind us", () => {
    expect(bookingPhase(stay, fromIst("2026-11-26", "12:40"))).toBe("lapsed");
    expect(bookingPhase(stay, fromIst("2026-12-01", "09:00"))).toBe("lapsed");
  });
});

describe("defaults", () => {
  it("opens the front-desk day at 9 am", () => {
    expect(DEFAULT_CHECK_TIME).toBe("09:00");
  });
});

describe("inr", () => {
  it("formats in Indian grouping with paise", () => {
    expect(inr(12_345_050)).toBe("INR 1,23,450.50");
    expect(inr(0)).toBe("INR 0.00");
    expect(inr(-500_000)).toBe("-INR 5,000.00");
  });
});

describe("overlaps", () => {
  const a = { checkIn: fromIst("2026-11-20", "14:00"), checkOut: fromIst("2026-11-22", "11:00") };
  it("is true when stays share a night", () => {
    expect(overlaps(a, { checkIn: fromIst("2026-11-21", "14:00"), checkOut: fromIst("2026-11-23", "11:00") })).toBe(true);
  });
  it("is false back to back", () => {
    expect(overlaps(a, { checkIn: fromIst("2026-11-22", "11:00"), checkOut: fromIst("2026-11-24", "11:00") })).toBe(false);
    expect(overlaps(a, { checkIn: fromIst("2026-11-18", "14:00"), checkOut: fromIst("2026-11-20", "14:00") })).toBe(false);
  });
});

describe("describeChanges", () => {
  const before: StaySnapshot = {
    roomCode: "A1",
    occupancy: "single",
    companionName: null,
    checkIn: fromIst("2026-11-20", "14:00"),
    checkOut: fromIst("2026-11-25", "11:00"),
    tentative: false,
    pickupMode: "self",
    pickupAt: null,
    pickupLocation: null,
    dropMode: "self",
    dropAt: null,
    dropLocation: null,
    ratePerNightPaise: 800_000,
    discountPct: 0,
    extras: [],
  };

  it("is empty when nothing the client sees changed", () => {
    expect(describeChanges(before, { ...before })).toEqual([]);
  });

  it("names a room change and a date change", () => {
    const out = describeChanges(before, { ...before, roomCode: "B2", checkOut: fromIst("2026-11-26", "11:00") });
    expect(out[0]).toBe("Room changed from A1 to B2");
    expect(out[1]).toMatch(/^Check-out changed from .* to /);
    expect(out).toHaveLength(2);
  });

  it("describes a pickup being arranged", () => {
    const out = describeChanges(before, {
      ...before,
      pickupMode: "tre",
      pickupAt: fromIst("2026-11-20", "10:00"),
      pickupLocation: "Vijayawada airport",
    });
    expect(out).toHaveLength(1);
    expect(out[0]).toMatch(/^Pickup arranged: .* from Vijayawada airport$/);
  });

  it("flags a charge change without quoting numbers", () => {
    expect(describeChanges(before, { ...before, discountPct: 10 })).toEqual(["Charges on the invoice have been updated"]);
  });

  it("reports tentative becoming confirmed", () => {
    expect(describeChanges({ ...before, tentative: true }, before)).toEqual(["Dates are now confirmed"]);
  });
});

describe("inMovement", () => {
  const now = fromIst("2026-11-20", "09:00");
  const stay = (over: Partial<Parameters<typeof inMovement>[1]> = {}) => ({
    status: "booked" as const,
    checkIn: fromIst("2026-11-21", "14:00"),
    tentative: false,
    ...over,
  });

  it("separates today, tomorrow and later in the month", () => {
    expect(inMovement("today", stay({ checkIn: fromIst("2026-11-20", "14:00") }), now)).toBe(true);
    expect(inMovement("tomorrow", stay(), now)).toBe(true);
    expect(inMovement("tomorrow", stay({ checkIn: fromIst("2026-11-22", "14:00") }), now)).toBe(false);
    expect(inMovement("thismonth", stay({ checkIn: fromIst("2026-11-28", "14:00") }), now)).toBe(true);
  });

  it("wraps next month over a year end", () => {
    const dec = fromIst("2026-12-10", "09:00");
    expect(inMovement("nextmonth", stay({ checkIn: fromIst("2027-01-05", "14:00") }), dec)).toBe(true);
    expect(inMovement("nextmonth", stay({ checkIn: fromIst("2026-12-20", "14:00") }), dec)).toBe(false);
  });

  it("splits tentative from confirmed", () => {
    expect(inMovement("tentative", stay({ tentative: true }), now)).toBe(true);
    expect(inMovement("confirmed", stay({ tentative: true }), now)).toBe(false);
    expect(inMovement("confirmed", stay(), now)).toBe(true);
  });

  it("stay means checked in, and finished or cancelled stays are never listed", () => {
    expect(inMovement("stay", stay({ status: "checked_in" }), now)).toBe(true);
    expect(inMovement("stay", stay(), now)).toBe(false);
    expect(inMovement("thismonth", stay({ status: "cancelled" }), now)).toBe(false);
    expect(inMovement("stay", stay({ status: "checked_out" }), now)).toBe(false);
  });
});

describe("which lead stages allow a room booking", () => {
  it("is Doctor Consultation, Booking Confirmed and Converted, and nothing else", () => {
    expect([...BOOKABLE_STAGES].sort()).toEqual(["booking_confirmed", "converted", "doctor_consultation"]);
  });

  it("still emails the client only once the booking is confirmed", () => {
    expect([...EMAIL_STAGES].sort()).toEqual(["booking_confirmed", "converted"]);
  });
});
