import { describe, expect, it } from "vitest";
import { nameKey, normalizeStayPhone, planCompanion } from "./stay-people";
import { createStaySchema, patchStaySchema } from "./stay-schemas";
import { deleteBlocker } from "./stay-billing";

describe("normalizeStayPhone", () => {
  it("reads the ways the front desk writes an Indian mobile", () => {
    expect(normalizeStayPhone("+918978800068")).toBe("+918978800068");
    expect(normalizeStayPhone("8978800068")).toBe("+918978800068");
    expect(normalizeStayPhone("08978800068")).toBe("+918978800068");
    expect(normalizeStayPhone("91 89788 00068")).toBe("+918978800068");
    expect(normalizeStayPhone("+91-89788-00068")).toBe("+918978800068");
  });
  it("keeps another country's number and rejects junk", () => {
    expect(normalizeStayPhone("+14155550123")).toBe("+14155550123");
    expect(normalizeStayPhone("12345")).toBeNull();
    expect(normalizeStayPhone("")).toBeNull();
    expect(normalizeStayPhone(null)).toBeNull();
  });
});

describe("nameKey", () => {
  it("ignores case, spacing, punctuation and titles", () => {
    expect(nameKey("  Dr.  Sai   Santosh ")).toBe("sai santosh");
    expect(nameKey("SAI SANTOSH")).toBe(nameKey("sai santosh"));
  });
});

describe("planCompanion", () => {
  const main = "guest-main";
  it("links an explicitly chosen guest", () => {
    expect(planCompanion({ mainGuestId: main, companionGuestId: "g2", companionName: "Someone else" })).toEqual({ kind: "existing", guestId: "g2" });
  });
  it("makes no guest when no second guest is named", () => {
    expect(planCompanion({ mainGuestId: main, companionName: "  " })).toEqual({ kind: "none" });
    expect(planCompanion({ mainGuestId: main })).toEqual({ kind: "none" });
  });
  it("links the guest who already owns the phone", () => {
    expect(
      planCompanion({ mainGuestId: main, companionName: "Sai Santosh", companionPhone: "9876543210", phoneOwner: { id: "g9", deleted: false } }),
    ).toEqual({ kind: "existing", guestId: "g9" });
  });
  it("makes a new guest with the phone when nobody holds it", () => {
    expect(planCompanion({ mainGuestId: main, companionName: "Sai Santosh", companionPhone: "9876543210", companionGender: "male" })).toEqual({
      kind: "create",
      fullName: "Sai Santosh",
      phone: "+919876543210",
      gender: "male",
    });
  });
  it("drops a phone the main guest already holds — a couple on one number", () => {
    expect(
      planCompanion({ mainGuestId: main, companionName: "Sai Santosh", companionPhone: "9876543210", phoneOwner: { id: main, deleted: false } }),
    ).toEqual({ kind: "create", fullName: "Sai Santosh", phone: null, gender: null });
  });
  it("drops a phone that belongs to a deleted guest instead of colliding with it", () => {
    expect(
      planCompanion({ mainGuestId: main, companionName: "Sai", companionPhone: "9876543210", phoneOwner: { id: "old", deleted: true } }),
    ).toMatchObject({ kind: "create", phone: null });
  });
  it("makes a phone-less guest from a bare name", () => {
    expect(planCompanion({ mainGuestId: main, companionName: " Sai Santosh " })).toEqual({ kind: "create", fullName: "Sai Santosh", phone: null, gender: null });
  });
});

describe("stay schemas", () => {
  const base = {
    guestId: "11111111-1111-4111-8111-111111111111",
    roomCode: "B5",
    occupancy: "single" as const,
    checkInDate: "2026-10-23",
    checkInTime: "09:00",
    checkOutDate: "2026-10-26",
    checkOutTime: "09:00",
    ratePerNightPaise: 0,
  };
  it("accepts a zero rate — a complimentary stay", () => {
    expect(createStaySchema.safeParse({ ...base, enquiryId: "22222222-2222-4222-8222-222222222222" }).success).toBe(true);
  });
  it("needs a lead for a booking but not for a past-stay record", () => {
    expect(createStaySchema.safeParse(base).success).toBe(false);
    expect(createStaySchema.safeParse({ ...base, recordOnly: true }).success).toBe(true);
  });
  it("takes a quantity on an extra line, at least one", () => {
    const ok = createStaySchema.safeParse({ ...base, recordOnly: true, extras: [{ description: "Attendant", amountPaise: 150000, quantity: 3 }] });
    expect(ok.success).toBe(true);
    const bad = createStaySchema.safeParse({ ...base, recordOnly: true, extras: [{ description: "Attendant", amountPaise: 150000, quantity: 0 }] });
    expect(bad.success).toBe(false);
  });
  it("still takes a line with no quantity", () => {
    expect(patchStaySchema.safeParse({ extras: [{ description: "Pickup", amountPaise: 200000 }] }).success).toBe(true);
  });
  it("takes a linked second guest", () => {
    const r = patchStaySchema.safeParse({ companionGuestId: "33333333-3333-4333-8333-333333333333", companionPhone: "9876543210" });
    expect(r.success).toBe(true);
  });
});

describe("deleteBlocker", () => {
  const plain = { recordOnly: false, status: "booked" as const, invoiceNumber: null, paymentCount: 0, emailed: false };
  it("lets a manager delete a test booking", () => {
    expect(deleteBlocker(plain)).toBeNull();
    expect(deleteBlocker({ ...plain, status: "cancelled" })).toBeNull();
  });
  it("lets a manager delete a past-stay record whatever its state", () => {
    expect(deleteBlocker({ ...plain, recordOnly: true, status: "checked_out" })).toBeNull();
  });
  it("keeps invoiced, paid, emailed and checked-in stays for an admin", () => {
    expect(deleteBlocker({ ...plain, invoiceNumber: "TRE/2026-27/0001" })).toMatch(/invoice/i);
    expect(deleteBlocker({ ...plain, paymentCount: 1 })).toMatch(/payment/i);
    expect(deleteBlocker({ ...plain, emailed: true })).toMatch(/emailed/i);
    expect(deleteBlocker({ ...plain, status: "checked_in" })).toMatch(/checked in/i);
  });
});
