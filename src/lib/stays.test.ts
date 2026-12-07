import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * createStay / updateStay / deleteStay against a fake database. What matters
 * here is the rules: a past-stay record never touches the lead, takes no
 * invoice number and no money; a double room's second guest becomes a guest
 * record of their own; a zero rate is a real answer.
 */
const m = vi.hoisted(() => {
  const state = {
    stay: null as null | Record<string, unknown>,
    lastStayCreate: null as null | { data: Record<string, unknown> },
    guestCreates: [] as Record<string, unknown>[],
  };
  const tx: Record<string, any> = {
    $queryRaw: vi.fn(async () => []),
    stay: {
      findFirst: vi.fn(async () => null),
      create: vi.fn(async (args: { data: Record<string, unknown> }) => {
        state.lastStayCreate = args;
        return { id: "stay-1", checkIn: args.data.checkIn, checkOut: args.data.checkOut, guestId: args.data.guestId, enquiryId: args.data.enquiryId };
      }),
    },
    guest: {
      findUnique: vi.fn(async () => null),
      findFirst: vi.fn(async () => ({ id: "g-main", gender: null, fullName: "Nitya Naresh" })),
      create: vi.fn(async (args: { data: Record<string, unknown> }) => {
        state.guestCreates.push(args.data);
        return { id: "g-new", fullName: args.data.fullName };
      }),
      update: vi.fn(async () => ({})),
    },
  };
  const prisma: Record<string, any> = {
    ...tx,
    $transaction: async (fn: (t: typeof tx) => unknown) => fn(tx),
    room: { findUnique: vi.fn(async () => ({ code: "B5", category: "executive", status: "ready" })) },
    enquiry: { findFirst: vi.fn(), update: vi.fn(async () => ({})), findUnique: vi.fn(), },
    activity: { create: vi.fn(async () => ({})) },
    stayNotification: { count: vi.fn(async () => 0) },
  };
  prisma.stay = {
    ...tx.stay,
    findUnique: vi.fn(async () => state.stay),
    count: vi.fn(async () => 0),
    delete: vi.fn(async () => ({})),
    update: vi.fn(),
  };
  return { state, tx, prisma };
});

vi.mock("./prisma", () => ({ prisma: m.prisma }));
vi.mock("./api", () => ({
  ApiError: class ApiError extends Error {
    constructor(public code: string, message: string, public status = 400) {
      super(message);
    }
  },
}));
vi.mock("./stage-transition", () => ({ applyStageTransition: vi.fn() }));
vi.mock("./guest-visits", () => ({ affectsVisited: () => false, refreshGuestVisited: vi.fn() }));
vi.mock("./tags-service", () => ({ syncEnquiryTags: vi.fn(async () => null) }));
vi.mock("./mailboxes", () => ({ getMailbox: vi.fn() }));
vi.mock("./mailer", () => ({ sendEmail: vi.fn() }));
vi.mock("./logger", () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));
vi.mock("./invoice-pdf", () => ({ renderInvoicePdf: vi.fn() }));
vi.mock("./stay-visits", () => ({ mirrorStay: vi.fn(async () => {}), releaseStayVisits: vi.fn(async () => {}) }));

import { buildInvoice, createStay, deleteStay, addPayment, updateStay } from "./stays";
import { mirrorStay, releaseStayVisits } from "./stay-visits";

const actor = { sub: "u1", role: "MANAGER", name: "Manager" };
const base = {
  guestId: "g-main",
  roomCode: "B5",
  occupancy: "single" as const,
  checkInDate: "2026-10-23",
  checkInTime: "09:00",
  checkOutDate: "2026-10-26",
  checkOutTime: "09:00",
  ratePerNightPaise: 0,
};

/** loadStay() reads this after create/update — a minimal full row. */
function row(over: Record<string, unknown> = {}) {
  return {
    id: "stay-1",
    guestId: "g-main",
    enquiryId: null,
    recordOnly: true,
    roomCode: "B5",
    room: { category: "executive", status: "ready" },
    guest: { id: "g-main", fullName: "Nitya Naresh", phone: null, email: null, city: null },
    companionGuest: null,
    companionGuestId: null,
    companionName: null,
    status: "checked_out",
    checkIn: new Date("2026-10-23T03:30:00Z"),
    checkOut: new Date("2026-10-26T03:30:00Z"),
    payments: [],
    revision: 1,
    notifiedRevision: 1,
    lastNotifiedAt: null,
    invoiceNumber: null,
    ...over,
  };
}

beforeEach(() => {
  m.state.lastStayCreate = null;
  m.state.guestCreates.length = 0;
  m.state.stay = row();
  vi.clearAllMocks();
  m.prisma.guest.findFirst.mockResolvedValue({ id: "g-main", gender: null, fullName: "Nitya Naresh" });
  m.tx.guest.findFirst.mockResolvedValue({ id: "g-main", gender: null, fullName: "Nitya Naresh" });
});

describe("recording a past stay", () => {
  it("is stored as checked out, with no lead, no money and no client to tell", async () => {
    await createStay({ ...base, recordOnly: true, ratePerNightPaise: 999, extras: [{ description: "x", amountPaise: 100 }] }, actor);
    const d = m.state.lastStayCreate!.data;
    expect(d).toMatchObject({ recordOnly: true, status: "checked_out", enquiryId: null, ratePerNightPaise: 0, discountPct: 0, notifiedRevision: 1 });
    expect(d.extras).toEqual([]);
    expect(d.checkedInAt).toEqual(d.checkIn);
    expect(d.checkedOutAt).toEqual(d.checkOut);
    // The lead is never touched, and the room's state today doesn't matter.
    expect(m.prisma.enquiry.update).not.toHaveBeenCalled();
  });

  it("checks the room against stays already recorded as finished", async () => {
    await createStay({ ...base, recordOnly: true }, actor);
    const where = m.tx.stay.findFirst.mock.calls[0][0].where;
    expect(where.status.in).toContain("checked_out");
  });

  it("refuses a stay that has not ended yet", async () => {
    await expect(createStay({ ...base, recordOnly: true, checkOutDate: "2099-01-01" }, actor)).rejects.toThrow(/already have ended/);
  });

  it("needs a guest that exists", async () => {
    m.prisma.guest.findFirst.mockResolvedValue(null);
    await expect(createStay({ ...base, recordOnly: true }, actor)).rejects.toThrow(/guest was not found/);
  });

  it("does not insist on naming the second guest of an old double", async () => {
    await createStay({ ...base, recordOnly: true, occupancy: "double" }, actor);
    expect(m.state.lastStayCreate!.data.companionGuestId).toBeNull();
    expect(m.state.guestCreates).toHaveLength(0);
  });
});

describe("a booking", () => {
  const lead = { id: "e1", stage: "booking_confirmed", guest: { gender: null, deletedAt: null } };

  it("accepts a zero nightly rate", async () => {
    m.prisma.enquiry.findFirst.mockResolvedValue(lead);
    await createStay({ ...base, enquiryId: "e1" }, actor);
    expect(m.state.lastStayCreate!.data).toMatchObject({ ratePerNightPaise: 0, recordOnly: false, enquiryId: "e1" });
    expect(m.state.lastStayCreate!.data.status).toBeUndefined(); // stays at the schema default, booked
  });

  it("needs the lead", async () => {
    await expect(createStay({ ...base }, actor)).rejects.toThrow(/needs the guest's lead/);
  });

  it("makes the second guest a guest record of their own, linked to the stay", async () => {
    m.prisma.enquiry.findFirst.mockResolvedValue(lead);
    await createStay({ ...base, enquiryId: "e1", occupancy: "double", companionName: "Sai Santosh", companionGender: "male" }, actor);
    expect(m.state.guestCreates).toEqual([{ fullName: "Sai Santosh", phone: null, gender: "male" }]);
    expect(m.state.lastStayCreate!.data).toMatchObject({ companionGuestId: "g-new", companionName: "Sai Santosh" });
  });

  it("links an existing guest chosen as the second guest instead of duplicating them", async () => {
    m.prisma.enquiry.findFirst.mockResolvedValue(lead);
    m.tx.guest.findFirst.mockResolvedValue({ id: "g-sai", fullName: "Sai Santosh Reddy", gender: "male" });
    await createStay({ ...base, enquiryId: "e1", occupancy: "double", companionGuestId: "g-sai", companionName: "Sai" }, actor);
    expect(m.state.guestCreates).toHaveLength(0);
    expect(m.state.lastStayCreate!.data).toMatchObject({ companionGuestId: "g-sai", companionName: "Sai Santosh Reddy" });
  });

  it("will not make a person their own second guest", async () => {
    m.prisma.enquiry.findFirst.mockResolvedValue(lead);
    await expect(createStay({ ...base, enquiryId: "e1", occupancy: "double", companionGuestId: "g-main" }, actor)).rejects.toThrow(/same person/);
  });

  it("still insists a double booking names the second guest", async () => {
    m.prisma.enquiry.findFirst.mockResolvedValue(lead);
    await expect(createStay({ ...base, enquiryId: "e1", occupancy: "double" }, actor)).rejects.toThrow(/second guest/);
  });
});

describe("Visit History follows the rooms", () => {
  it("is told about a new booking", async () => {
    m.prisma.enquiry.findFirst.mockResolvedValue({ id: "e1", stage: "booking_confirmed", guest: { gender: null, deletedAt: null } });
    await createStay({ ...base, enquiryId: "e1" }, actor);
    expect(mirrorStay).toHaveBeenCalledWith("stay-1");
  });

  it("lets go of a booking's rows before the booking is deleted", async () => {
    await deleteStay("stay-1", actor, true);
    expect(releaseStayVisits).toHaveBeenCalledWith("stay-1");
    expect(vi.mocked(releaseStayVisits).mock.invocationCallOrder[0]).toBeLessThan(m.prisma.stay.delete.mock.invocationCallOrder[0]);
  });
});

describe("a record has no billing", () => {
  it("is never invoiced, so no invoice number is used up", async () => {
    await expect(buildInvoice("stay-1")).rejects.toThrow(/no invoice/);
    expect(m.prisma.stay.update).not.toHaveBeenCalled();
  });

  it("takes no payments", async () => {
    await expect(addPayment("stay-1", { amountPaise: 100, paidDate: "2026-10-26", method: "UPI" }, actor)).rejects.toThrow(/no billing/);
  });
});

describe("deleting a stay", () => {
  it("lets a manager delete a test booking", async () => {
    m.state.stay = row({ recordOnly: false, status: "booked", enquiryId: "e1" });
    await deleteStay("stay-1", actor, false);
    expect(m.prisma.stay.delete).toHaveBeenCalledWith({ where: { id: "stay-1" } });
    expect(m.prisma.activity.create.mock.calls[0][0].data.actionType).toBe("stay_deleted");
  });

  it("lets a manager delete a past-stay record", async () => {
    await deleteStay("stay-1", actor, false);
    expect(m.prisma.stay.delete).toHaveBeenCalled();
  });

  it("stops a manager deleting a stay that has been invoiced — but not an admin", async () => {
    m.state.stay = row({ recordOnly: false, status: "booked", enquiryId: "e1", invoiceNumber: "TRE/2026-27/0001" });
    await expect(deleteStay("stay-1", actor, false)).rejects.toThrow(/Only an admin/);
    expect(m.prisma.stay.delete).not.toHaveBeenCalled();
    await deleteStay("stay-1", actor, true);
    expect(m.prisma.stay.delete).toHaveBeenCalled();
  });
});

describe("a shared room with different dates", () => {
  const ist = (day: string, time = "09:00") => new Date(`${day}T${time}:00+05:30`);
  const double = { ...base, recordOnly: true, occupancy: "double" as const, companionName: "Zz Partner" };

  it("holds the room across both and keeps each person's own", async () => {
    await createStay({ ...double, companionCheckInDate: "2026-10-21" }, actor);
    expect(m.state.lastStayCreate!.data).toMatchObject({
      checkIn: ist("2026-10-21"),
      checkOut: ist("2026-10-26"),
      guestCheckIn: ist("2026-10-23"),
      companionCheckIn: null,
      guestArrivedAt: ist("2026-10-23"),
      companionArrivedAt: ist("2026-10-21"),
    });
  });

  const update = vi.fn(async (a: { data: Record<string, unknown> }) => ({ ...(m.state.stay as object), ...a.data }));
  beforeEach(() => {
    m.tx.stay.update = update;
    m.tx.stayChange = { create: vi.fn(async () => ({})) };
    m.prisma.stay.update = update;
  });
  const saved = () => update.mock.calls[0][0].data;
  const before = (over: Record<string, unknown>) =>
    row({
      recordOnly: false, status: "booked", occupancy: "double", companionName: "Zz Partner", companionGuestId: "g-2",
      checkIn: ist("2026-10-21"), checkOut: ist("2026-10-26"), guestCheckIn: ist("2026-10-23"), guestCheckOut: null,
      companionCheckIn: null, companionCheckOut: null, extras: [], tentative: false, pickupMode: "self", dropMode: "self",
      ratePerNightPaise: 0, discountPct: 0, reference: "Direct", ...over,
    });

  it("leaves the other person's dates alone when one person's change", async () => {
    m.state.stay = before({});
    await updateStay("stay-1", { checkInDate: "2026-10-24" }, actor);
    expect(saved()).toMatchObject({ checkIn: ist("2026-10-21"), guestCheckIn: ist("2026-10-24"), companionCheckIn: null });
  });

  it("puts them back together when the second guest's dates are cleared", async () => {
    m.state.stay = before({});
    await updateStay("stay-1", { companionCheckInDate: null }, actor);
    expect(saved()).toMatchObject({ checkIn: ist("2026-10-23"), guestCheckIn: null, companionCheckIn: null });
  });
});
