import { describe, expect, it } from "vitest";
import { cardGender, formFill, statedAgeData, tidyGender } from "./form-person";
import { createStaySchema } from "./stay-schemas";
import { createEnquirySchema, updateGuestSchema } from "./validation";

const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
const empty = { gender: null, dateOfBirth: null, formAge: null, formAgeOn: null };
const person = { gender: "f", dateOfBirth: "1983-03-25", statedAge: 42 };

describe("cardGender", () => {
  it.each([["M", "male"], ["f", "female"], ["Female.", "female"], ["male (he)", "male"], ["Other", "other"]])("reads %s", (raw, g) => {
    expect(cardGender(raw)).toBe(g);
  });
  it.each(["", "malr", "prefer not to say", null])("makes nothing of %j", (raw) => {
    expect(cardGender(raw)).toBeUndefined();
  });
});

describe("statedAgeData", () => {
  it("dates the age to the day of the form", () => {
    expect(statedAgeData(person, new Date("2026-11-26T18:20:00Z"))).toEqual({ formAge: 42, formAgeOn: day("2026-11-26") });
  });
  it("keeps nothing without an age or a date for it", () => {
    expect(statedAgeData({ ...person, statedAge: null }, new Date())).toEqual({});
    expect(statedAgeData(person, null)).toEqual({});
  });
});

describe("formFill", () => {
  it("fills an empty card", () => {
    expect(formFill(empty, person, day("2026-11-26"))).toEqual({
      gender: "female", dateOfBirth: day("1983-03-25"), formAge: 42, formAgeOn: day("2026-11-26"),
    });
  });
  it("leaves what the card already says", () => {
    const card = { gender: "male", dateOfBirth: day("1970-01-01"), formAge: 50, formAgeOn: day("2026-12-01") };
    expect(formFill(card, person, day("2026-11-26"))).toEqual({});
  });
  it("replaces an older form's age with a newer one", () => {
    const card = { ...empty, formAge: 40, formAgeOn: day("2025-01-01") };
    expect(formFill(card, { ...person, gender: null, dateOfBirth: null }, day("2026-11-26"))).toEqual({ formAge: 42, formAgeOn: day("2026-11-26") });
  });
});

describe("tidyGender", () => {
  it.each([["Female", "female"], ["m", "male"], ["femsle", "female"], ["Make", "male"], ["  ", null]])("reads a stored %j", (from, to) => {
    expect(tidyGender(from)).toBe(to);
  });
  it.each(["malr", "mail", "unsure"])("leaves %j for a person", (from) => {
    expect(tidyGender(from)).toBeUndefined();
  });
});

describe("gender at the doors", () => {
  const lead = (gender: string) => createEnquirySchema.parse({ fullName: "Asha", phone: "+919800000001", source: "other", gender });

  it("keeps the standard word on a new lead, and drops what it cannot read", () => {
    expect(lead("F").gender).toBe("female");
    expect(lead("Male").gender).toBe("male");
    expect(lead("femsle").gender).toBeUndefined();
    expect(lead("").gender).toBeUndefined();
  });

  it("reads the spelling on an edit, and still refuses nonsense", () => {
    expect(updateGuestSchema.parse({ gender: "Female" }).gender).toBe("female");
    expect(updateGuestSchema.safeParse({ gender: "femsle" }).success).toBe(false);
  });

  it("does the same for a booking, where blank still clears", () => {
    const stay = (guestGender: string | null, companionGender?: string) =>
      createStaySchema.parse({
        guestId: "11111111-1111-4111-8111-111111111111", recordOnly: true, roomCode: "A1", occupancy: "double",
        checkInDate: "2026-12-04", checkInTime: "13:00", checkOutDate: "2026-12-05", checkOutTime: "11:00",
        ratePerNightPaise: 0, guestGender, companionGender,
      });
    expect(stay("Female", "m")).toMatchObject({ guestGender: "female", companionGender: "male" });
    expect(stay(null).guestGender).toBeNull();
    expect(stay("???").guestGender).toBeUndefined();
  });
});
