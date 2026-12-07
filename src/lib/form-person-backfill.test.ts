import { describe, expect, it } from "vitest";
import { planBackfill, type BackfillCard } from "./form-person-backfill";
import { MEDICAL_FORM_SUBJECT_SUBSTRING as SUBJECT } from "./medical-form-parser";

const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
const form = (born: string, over: { name?: string; age?: string; gender?: string; on?: string } = {}) => ({
  subject: SUBJECT,
  body: `First Name ${over.name ?? "Asha"} Last Name Rao Age ${over.age ?? "43"} Date of Birth ${born} Gender ${over.gender ?? "F"} Mobile Number +919800000001`,
  sentAt: day(over.on ?? "2026-11-26"),
});
const card = (forms: BackfillCard["forms"], over: Partial<BackfillCard> = {}): BackfillCard => ({
  guestId: "g1", fullName: "Asha Rao", gender: null, dateOfBirth: null, formAge: null, formAgeOn: null, forms, ...over,
});

describe("planBackfill", () => {
  it("fills what the card is missing", () => {
    expect(planBackfill(card([form("25.03.83")]))).toMatchObject({ fill: { gender: "female", dateOfBirth: day("1983-03-25") }, review: [] });
  });

  it("never replaces what is there", () => {
    expect(planBackfill(card([form("25.03.83")], { gender: "female", dateOfBirth: day("1970-01-01") })).fill).toEqual({});
  });

  it("falls back to the newest stated age", () => {
    const p = planBackfill(card([form("03/1993", { age: "32", on: "2025-01-05" }), form("03/1993", { age: "33" })]));
    expect(p.fill).toEqual({ gender: "female", formAge: 33, formAgeOn: day("2026-11-26") });
  });

  it("leaves a date for a person to settle when the forms disagree", () => {
    const p = planBackfill(card([form("25.03.83"), form("25.03.84")]));
    expect(p.fill).toEqual({ gender: "female" });
    expect(p.review[0]).toContain("disagree on date of birth");
  });

  it("holds back a date far from the age the same form states", () => {
    const p = planBackfill(card([form("25.03.83", { age: "29" })]));
    expect(p.fill.dateOfBirth).toBeUndefined();
    expect(p.review[0]).toContain("the form says 29");
  });

  it("holds back a date that makes the guest a child", () => {
    expect(planBackfill(card([form("25/03/20", { age: "" })])).fill.dateOfBirth).toBeUndefined();
  });

  it("takes nothing from a form naming somebody else", () => {
    const p = planBackfill(card([form("25.03.83", { name: "Venkat", gender: "M" })]));
    expect(p.fill).toEqual({});
    expect(p.review[0]).toContain("names Venkat Rao");
  });

  it("takes nothing from a form whose gender contradicts the card", () => {
    expect(planBackfill(card([form("25.03.83", { gender: "M" })], { gender: "female" })).fill).toEqual({});
  });
});
