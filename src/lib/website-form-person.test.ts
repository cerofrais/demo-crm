import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ guests: vi.fn(), records: vi.fn(), messages: vi.fn() }));
vi.mock("./prisma", () => ({
  prisma: { guest: { findMany: m.guests }, healthProfile: { findMany: m.records }, message: { findMany: m.messages } },
}));

import { websiteFormPerson } from "./website-form-person";

const form = (fullName: string) => ({ fullName, phone: "+919800000001", email: "shared@example.com" });
const owner = { id: "g-owner", fullName: "Asha Nair" };
const cards = (holders: unknown[], household: unknown[] = []) =>
  m.guests.mockResolvedValueOnce(holders).mockResolvedValueOnce(household);
const earlier = (...names: string[]) =>
  m.records.mockResolvedValue(names.map((subjectName) => ({ guestId: "g-owner", subjectName })));

beforeEach(() => {
  vi.resetAllMocks();
  m.records.mockResolvedValue([]);
  m.messages.mockResolvedValue([]);
});

describe("whose website form it is", () => {
  it("is nobody's in particular when the contact is new", async () => {
    cards([]);
    expect(await websiteFormPerson(form("Ravi Menon"))).toEqual({ kind: "default" });
  });

  it("stays with the card of the same name", async () => {
    cards([owner]);
    expect(await websiteFormPerson(form("Asha N"))).toEqual({ kind: "default" });
  });

  it("stays with a card known by a nickname when it holds no earlier form", async () => {
    cards([{ id: "g-owner", fullName: "Sunny" }]);
    expect(await websiteFormPerson(form("Ravi Menon"))).toEqual({ kind: "default" });
  });

  it("is a second person when an earlier form named somebody else", async () => {
    cards([owner]);
    earlier("Asha Nair");
    expect(await websiteFormPerson(form("Ravi Menon"))).toEqual({ kind: "new", owner });
  });

  it("reads the names on earlier website-form emails", async () => {
    cards([owner]);
    m.messages.mockResolvedValue([
      {
        guestId: "g-owner",
        subject: "Contact form - New Enquiry",
        body: "Name: Asha Nair\nEmail: shared@example.com\nPhone: +919800000001\nMessage: hello",
      },
    ]);
    expect(await websiteFormPerson(form("Ravi Menon"))).toEqual({ kind: "new", owner });
  });

  it("stays with a nickname card whose earlier form carried this name", async () => {
    cards([{ id: "g-owner", fullName: "Sunny" }]);
    earlier("Ravi Menon");
    expect(await websiteFormPerson(form("Ravi Menon"))).toEqual({ kind: "default" });
  });

  it("finds the second person's own card next time", async () => {
    cards([owner], [{ id: "g-second", fullName: "Ravi Menon" }]);
    expect(await websiteFormPerson(form("Ravi Menon"))).toEqual({ kind: "card", guestId: "g-second" });
  });

  it("picks the card of that name when the phone and email are on two", async () => {
    cards([owner, { id: "g-mail", fullName: "Ravi Menon" }]);
    expect(await websiteFormPerson(form("Ravi Menon"))).toEqual({ kind: "card", guestId: "g-mail" });
  });
});
