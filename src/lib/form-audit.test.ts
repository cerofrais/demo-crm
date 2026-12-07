import { describe, expect, it, vi } from "vitest";

vi.mock("./prisma", () => ({ prisma: {} }));

import { classifyForm, type FormFacts } from "./form-audit";

const base = (over: Partial<FormFacts> = {}): FormFacts => ({
  name: "Aruna Elimineti",
  phone: "+919959977662",
  gender: "female",
  dateOfBirth: null,
  wantsLead: true,
  stored: true,
  record: { guestId: "g-owner" },
  owner: { id: "g-owner", fullName: "Aruna Elimineti", gender: "female", dateOfBirth: null },
  subject: { id: "g-owner", hasLead: true },
  ownerOtherFormNames: [],
  ...over,
});

describe("classifyForm", () => {
  it("a form that is stored, on the right card, with a lead, is clean", () => {
    expect(classifyForm(base())).toEqual([]);
  });

  it("a form in the mailbox that the CRM never saw is not-ingested", () => {
    expect(classifyForm(base({ stored: false, record: null, owner: null, subject: null }))).toEqual(["not-ingested"]);
  });

  it("a message with no health record behind it is stored-without-record", () => {
    expect(classifyForm(base({ record: null }))).toEqual(["stored-without-record"]);
  });

  it("a card with no lead is flagged only for a form on or after the cutoff", () => {
    expect(classifyForm(base({ subject: { id: "g-owner", hasLead: false } }))).toEqual(["no-lead"]);
    expect(classifyForm(base({ wantsLead: false, subject: { id: "g-owner", hasLead: false } }))).toEqual([]);
  });

  it("a lead on a pre-cutoff form is information, not a fault", () => {
    expect(classifyForm(base({ wantsLead: false }))).toEqual(["lead-before-cutoff"]);
  });

  it("Srinath on Aruna's phone: a different person with no card of his own", () => {
    const issues = classifyForm(
      base({
        name: "Srinath Lingamdinne",
        gender: null,
        subject: null,
        ownerOtherFormNames: ["Aruna Elimineti"],
        owner: { id: "g-owner", fullName: "Mrs Aruna Rani Elimineti", gender: null, dateOfBirth: null },
      }),
    );
    expect(issues).toContain("shares-phone-no-own-card");
  });

  it("a different name on a card with no form of its own is a different person", () => {
    const issues = classifyForm(
      base({
        name: "Chitra Raghunathan",
        gender: "female",
        subject: null,
        ownerOtherFormNames: [],
        owner: { id: "g-owner", fullName: "Suchita", gender: null, dateOfBirth: null },
      }),
    );
    expect(issues).toContain("shares-phone-no-own-card");
  });

  it("flags a record filed on the owner when the person has a card of their own", () => {
    const issues = classifyForm(base({ record: { guestId: "g-owner" }, subject: { id: "g-kin", hasLead: true } }));
    expect(issues).toContain("record-on-wrong-card");
  });
});
