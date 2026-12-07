import { describe, expect, it, vi } from "vitest";

vi.mock("./prisma", () => ({ prisma: {} }));
vi.mock("./api", () => ({ ApiError: class extends Error {} }));
vi.mock("./stays", () => ({ updateStay: vi.fn() }));

import { patchVisitSchema, planVisitEdit, type EditableVisit } from "./visit-edit";

const day = (s: string) => new Date(`${s}T00:00:00.000Z`);
const rooms = [{ code: "A2", category: "executive" as const }, { code: "D1", category: "premium" as const }];
const editor = { name: "Manager", at: day("2026-12-02") };

function row(over: Partial<EditableVisit> = {}): EditableVisit {
  return {
    id: "v1", guestName: "MRS ASHA RAO", phone: "+919800000001", email: null, nationality: "INDIAN", age: 46,
    arrivalDate: day("2026-11-29"), departureDate: day("2026-12-04"), nights: 5, dayVisit: false, didNotArrive: false,
    occupancy: "double", paymentType: "paid", details: { Comments: "likes quiet" }, issues: ["check me"],
    roomCode: null, roomCategory: null, stayId: null, stay: null,
    ...over,
  } as EditableVisit;
}

const booked = (over: Partial<EditableVisit> = {}) =>
  row({ stayId: "s1", stay: { status: "booked", recordOnly: false }, roomCode: "A2", roomCategory: "executive", ...over });

const plan = (r: EditableVisit, patch: Parameters<typeof planVisitEdit>[1]) => planVisitEdit(r, patch, rooms, editor);
const ok = (r: EditableVisit, patch: Parameters<typeof planVisitEdit>[1]) => {
  const p = plan(r, patch);
  if (!p.ok) throw new Error(p.error);
  return p;
};

describe("correcting a row that is on no booking", () => {
  it("takes the category from the room chosen, and reserves nothing", () => {
    const p = ok(row(), { roomCode: "D1" });
    expect(p.stayPatch).toBeNull();
    expect(p.data).toMatchObject({ roomCode: "D1", roomCategory: "premium", editedByName: "Manager", editedAt: editor.at });
  });

  it("accepts a category on its own, and drops a room that is not of it", () => {
    expect(ok(row(), { roomCategory: "premium" }).data).toMatchObject({ roomCategory: "premium" });
    expect(ok(row({ roomCode: "A2", roomCategory: "executive" }), { roomCategory: "premium" }).data).toMatchObject({ roomCode: null });
  });

  it("remembers a typed age, and forgets it when the age is cleared", () => {
    expect(ok(row(), { age: 47 }).data).toMatchObject({ age: 47, ageCorrected: true });
    expect(ok(row(), { age: null }).data).toMatchObject({ age: null, ageCorrected: false });
    expect(ok(row(), { nationality: "OMANI" }).data).not.toHaveProperty("ageCorrected");
  });

  it("counts the nights from corrected dates", () => {
    expect(ok(row(), { departureDate: "2026-12-01" }).data).toMatchObject({ nights: 2, departureDate: day("2026-12-01") });
    expect(plan(row(), { departureDate: "2026-11-01" })).toMatchObject({ ok: false });
  });

  it("stores phones and emails the way the rest of the CRM does", () => {
    expect(ok(row(), { phone: "98000 00002", email: "A@Example.com" }).data).toMatchObject({ phone: "+919800000002", email: "a@example.com" });
    expect(plan(row(), { phone: "123" })).toMatchObject({ ok: false });
    expect(plan(row(), { email: "nope" })).toMatchObject({ ok: false });
  });

  it("changes only the detail edited, and can clear the checking note", () => {
    const p = ok(row(), { details: { Reference: "friend" }, clearIssues: true });
    expect(p.data).toMatchObject({ details: { Comments: "likes quiet", Reference: "friend" }, issues: [] });
  });

  it("writes nothing when nothing differs", () => {
    expect(ok(row(), { guestName: "MRS ASHA RAO", nights: 5, roomCode: null })).toMatchObject({ data: null, stayPatch: null, changed: [] });
  });

  it("refuses a room that does not exist", () => {
    expect(plan(row(), { roomCode: "Z9" })).toMatchObject({ ok: false });
  });
});

describe("correcting a row that is on a booking", () => {
  it("sends room and date changes to the booking", () => {
    const p = ok(booked(), { roomCode: "D1", departureDate: "2026-12-05" });
    expect(p.stayPatch).toEqual({ roomCode: "D1", checkOutDate: "2026-12-05" });
    // The booking writes those back onto the row; the row is not edited by hand.
    expect(p.data).toBeNull();
  });

  it("keeps the list's own fields on the row", () => {
    const p = ok(booked(), { paymentType: "complimentary" });
    expect(p.stayPatch).toBeNull();
    expect(p.data).toMatchObject({ paymentType: "complimentary" });
  });

  it("leaves what only Rooms can change to Rooms", () => {
    expect(plan(booked(), { occupancy: "single" })).toMatchObject({ ok: false });
    expect(plan(booked(), { didNotArrive: true })).toMatchObject({ ok: false });
    expect(plan(booked(), { roomCode: null })).toMatchObject({ ok: false });
    expect(plan(booked(), { arrivalDate: null })).toMatchObject({ ok: false });
    expect(plan(booked(), { roomCategory: "premium" })).toMatchObject({ ok: false });
  });
});

describe("what the page may send", () => {
  it("rejects dates that do not exist and fields that are not editable", () => {
    expect(patchVisitSchema.safeParse({ arrivalDate: "2026-02-31" }).success).toBe(false);
    expect(patchVisitSchema.safeParse({ guestId: "x" }).success).toBe(false);
    expect(patchVisitSchema.safeParse({ roomCode: "A2", nights: null }).success).toBe(true);
  });
});

describe("correcting the second guest's row on a booking", () => {
  it("moves their dates, not the first guest's", () => {
    expect(ok(booked({ stayRole: "companion" }), { departureDate: "2026-12-05" }).stayPatch).toEqual({ companionCheckOutDate: "2026-12-05" });
  });
});
