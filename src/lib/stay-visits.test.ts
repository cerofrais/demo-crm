import { describe, expect, it, vi } from "vitest";
import type { VisitRecord } from "@prisma/client";

vi.mock("./prisma", () => ({ prisma: {} }));
vi.mock("./logger", () => ({ logger: { error: vi.fn() } }));

import { bookedPayment, matchVisitRow, planRelease, planStayVisits, type MirrorStay } from "./stay-visits";

const day = (s: string) => new Date(`${s}T00:00:00.000Z`);

/** Noon in India on 29 November to noon on 4 December. */
function stay(over: Partial<MirrorStay> = {}): MirrorStay {
  return {
    id: "s1",
    status: "booked",
    recordOnly: false,
    occupancy: "double",
    checkIn: new Date("2026-11-29T06:30:00Z"),
    checkOut: new Date("2026-12-04T06:30:00Z"),
    roomCode: "A2",
    roomCategory: "executive",
    ratePerNightPaise: 1_000_00,
    discountPct: 0,
    extras: [],
    people: [
      { role: "guest", guestId: "g1", name: "Asha Rao", phone: "+919800000001", email: null, dateOfBirth: new Date("1980-01-01") },
      { role: "companion", guestId: "g2", name: "Vikram Rao", phone: null, email: null, dateOfBirth: null },
    ],
    ...over,
  };
}

function visit(over: Partial<VisitRecord> = {}): VisitRecord {
  return {
    id: "v1",
    sourceKey: "visit:2026-11-29:asha rao:+919800000001",
    staySheetRow: 12,
    paidSheetRow: null,
    arrivalDate: day("2026-11-29"),
    departureDate: day("2026-12-04"),
    nights: 5,
    dayVisit: false,
    didNotArrive: false,
    guestName: "MRS ASHA RAO",
    phone: "+919800000001",
    email: null,
    nationality: "INDIAN",
    occupancy: "double",
    partyKey: null,
    paymentType: "gift_voucher",
    age: 46,
    details: { Comments: "likes quiet" },
    issues: [],
    guestId: "g1",
    matchedBy: "phone",
    roomCode: null,
    roomCategory: null,
    stayId: null,
    stayRole: null,
    beforeStay: null,
    editedAt: null,
    editedByName: null,
    importedAt: day("2026-11-30"),
    updatedAt: day("2026-11-30"),
    ...over,
  } as VisitRecord;
}

const made = (role: "guest" | "companion", over: Partial<VisitRecord> = {}) =>
  visit({
    id: `made-${role}`,
    sourceKey: `stay:s1:${role}`,
    staySheetRow: null,
    stayId: "s1",
    stayRole: role,
    guestId: role === "guest" ? "g1" : "g2",
    ...over,
  });

describe("a booking appears on Visit History", () => {
  it("adds a row for each person in the room", () => {
    const actions = planStayVisits(stay(), [], []);
    expect(actions.map((a) => a.kind)).toEqual(["create", "create"]);
    const first = actions[0].kind === "create" ? actions[0].data : null;
    expect(first).toMatchObject({
      stayId: "s1", stayRole: "guest", guestId: "g1", guestName: "Asha Rao", roomCode: "A2", roomCategory: "executive",
      arrivalDate: day("2026-11-29"), departureDate: day("2026-12-04"), nights: 5, occupancy: "double", paymentType: "paid", age: 46,
      partyKey: "stay:s1",
    });
  });

  it("takes over the guest list's own row instead of adding a second one", () => {
    const actions = planStayVisits(stay(), [], [visit()]);
    expect(actions.map((a) => a.kind)).toEqual(["update", "create"]);
    const taken = actions[0].kind === "update" ? actions[0].data : null;
    expect(taken).toMatchObject({ stayId: "s1", stayRole: "guest", roomCode: "A2", guestId: "g1" });
    // The list's own name, payment and notes stand.
    expect(taken).not.toHaveProperty("guestName");
    expect(taken).not.toHaveProperty("paymentType");
    expect(taken).not.toHaveProperty("issues");
  });

  it("notes what the list said when the booking disagrees", () => {
    const actions = planStayVisits(stay({ occupancy: "single", people: stay().people.slice(0, 1) }), [], [
      visit({ departureDate: null, nights: 7, occupancy: "single" }),
    ]);
    const data = actions[0].kind === "update" ? actions[0].data : null;
    expect(data?.issues).toEqual([expect.stringContaining("2026-11-29 to no departure, 7 nights, single")]);
  });

  it("keeps the room and dates of its rows current", () => {
    const actions = planStayVisits(stay({ roomCode: "D1", roomCategory: "premium" }), [made("guest"), made("companion")], []);
    expect(actions).toHaveLength(2);
    for (const a of actions) expect(a.kind === "update" && a.data.roomCode).toBe("D1");
  });

  it("leaves a corrected row's name and payment alone", () => {
    const [a] = planStayVisits(stay({ occupancy: "single", people: stay().people.slice(0, 1) }), [made("guest", { editedAt: day("2026-12-01") })], []);
    const data = a.kind === "update" ? a.data : null;
    expect(data).toMatchObject({ roomCode: "A2" });
    expect(data).not.toHaveProperty("guestName");
    expect(data).not.toHaveProperty("paymentType");
  });

  it("swaps the row when somebody else takes the second place", () => {
    const people = [stay().people[0], { role: "companion" as const, guestId: "g3", name: "Meera N", phone: null, email: null, dateOfBirth: null }];
    const actions = planStayVisits(stay({ people }), [made("guest"), made("companion")], []);
    expect(actions.map((a) => a.kind)).toEqual(["delete", "update", "create"]);
  });
});

describe("a booking that goes away", () => {
  it("takes the rows it added with it", () => {
    const actions = planStayVisits(stay({ status: "cancelled" }), [made("guest"), made("companion")], []);
    expect(actions).toEqual([{ kind: "delete", id: "made-guest" }, { kind: "delete", id: "made-companion" }]);
  });

  it("puts a guest list row back as it was, marked as not having come if cancelled", () => {
    const original = visit({ departureDate: null, nights: 7, occupancy: "single" });
    const [taken] = planStayVisits(stay({ occupancy: "single", people: stay().people.slice(0, 1) }), [], [original]);
    const data = (taken.kind === "update" ? taken.data : {}) as Partial<VisitRecord>;
    const after = visit({ ...original, ...data });

    const removed = planRelease(after, "removed");
    expect(removed.kind === "update" && removed.data).toMatchObject({
      stayId: null, roomCode: null, departureDate: null, nights: 7, occupancy: "single", issues: [],
    });
    const cancelled = planRelease(after, "cancelled");
    expect(cancelled.kind === "update" && cancelled.data).toMatchObject({ didNotArrive: true, issues: ["the room booking was cancelled"] });
  });
});

describe("matching a booking to a guest list row", () => {
  const who = { guestId: "g1", name: "Asha Rao", phone: "+919800000001" };

  it("allows the arrival to be a day out, and no more", () => {
    expect(matchVisitRow(who, "2026-11-30", [visit()])).not.toBeNull();
    expect(matchVisitRow(who, "2026-12-01", [visit()])).toBeNull();
  });

  it("never takes another guest's row, whatever the name", () => {
    expect(matchVisitRow(who, "2026-11-29", [visit({ guestId: "other" })])).toBeNull();
  });

  it("matches an unlinked row by name, titles aside", () => {
    expect(matchVisitRow(who, "2026-11-29", [visit({ guestId: null, phone: null })])).not.toBeNull();
    expect(matchVisitRow(who, "2026-11-29", [visit({ guestId: null, phone: "+919899999999" })])).toBeNull();
    expect(matchVisitRow(who, "2026-11-29", [visit({ guestId: null, phone: null, guestName: "MR VIKRAM RAO" })])).toBeNull();
  });
});

describe("paid or complimentary", () => {
  it("is read from what the booking charges", () => {
    expect(bookedPayment(stay())).toBe("paid");
    expect(bookedPayment(stay({ ratePerNightPaise: 0 }))).toBe("complimentary");
    expect(bookedPayment(stay({ recordOnly: true, ratePerNightPaise: 0 }))).toBe("unknown");
  });
});

describe("a second guest with dates of their own", () => {
  it("writes each person's own arrival, departure and nights", () => {
    const own = { checkIn: new Date("2026-12-01T06:30:00Z"), checkOut: new Date("2026-12-04T06:30:00Z") };
    const [guest, companion] = stay().people;
    const [a, b] = planStayVisits(stay({ people: [{ ...guest, booked: own }, companion] }), [], []);
    expect(a).toMatchObject({ kind: "create", data: { arrivalDate: day("2026-12-01"), departureDate: day("2026-12-04"), nights: 3 } });
    expect(b).toMatchObject({ kind: "create", data: { arrivalDate: day("2026-11-29"), nights: 5 } });
  });
});
