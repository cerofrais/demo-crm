import { describe, expect, it } from "vitest";
import { planWebsiteGender, type GenderCard } from "./website-gender-backfill";

const SUBJECT = "Contact Page - Form Submission";
const form = (name: string, at = "2026-09-01", subject = SUBJECT) => ({
  subject,
  body: `Page URL : https://trewellness.in/ Name : ${name} Email : a@example.com Phone : 9876543210`,
  sentAt: new Date(at),
});
const card = (over: Partial<GenderCard> = {}): GenderCard => ({
  fullName: "Asha Rao",
  gender: null,
  mails: [form("Ms Asha Rao")],
  ...over,
});

describe("planWebsiteGender", () => {
  it("takes the title as submitted", () => {
    expect(planWebsiteGender(card())).toEqual({ kind: "fill", gender: "female" });
    expect(planWebsiteGender(card({ mails: [form("Mr Asha Rao")] }))).toEqual({ kind: "fill", gender: "male" });
    expect(planWebsiteGender(card({ mails: [form("Mrs. Asha Rao")] }))).toEqual({ kind: "fill", gender: "female" });
    expect(planWebsiteGender(card({ gender: " ", mails: [form("Miss Asha Rao")] }))).toEqual({ kind: "fill", gender: "female" });
  });

  it("goes by the newest form that names the guest", () => {
    const mails = [form("Ms Asha Rao", "2026-10-01"), form("Mr Asha Rao", "2026-08-01"), form("Mr Vikram Shah", "2026-11-01")];
    expect(planWebsiteGender(card({ mails }))).toEqual({ kind: "fill", gender: "female" });
  });

  it("leaves a card alone when only somebody else is named", () => {
    expect(planWebsiteGender(card({ mails: [form("Mr Vikram Shah")] }))).toEqual({ kind: "other_name" });
  });

  it("never replaces a gender already on the card", () => {
    expect(planWebsiteGender(card({ gender: "female" }))).toEqual({ kind: "agrees" });
    expect(planWebsiteGender(card({ gender: "male" }))).toEqual({ kind: "differs", card: "male", form: "female" });
  });

  it("reads nothing from untitled forms, doctors, or replies", () => {
    expect(planWebsiteGender(card({ mails: [form("Asha Rao")] }))).toEqual({ kind: "no_title" });
    expect(planWebsiteGender(card({ mails: [form("Dr Asha Rao")] }))).toEqual({ kind: "no_title" });
    expect(planWebsiteGender(card({ mails: [form("Ms Asha Rao", "2026-09-01", `Re: ${SUBJECT}`)] }))).toEqual({ kind: "no_title" });
  });
});
