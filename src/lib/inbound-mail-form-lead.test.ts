import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * A medical screening form must always end with a lead on the board.
 *
 * The bug: the form is matched to a guest by phone, and a guest already on file
 * got the health record attached but a lead only if they ALREADY had one.
 * Imported / past guests have none, so their forms — Vansee Modugula, Swapna
 * Duddupudi and Chitra Raghunathan's in one week — left no card at all.
 */
const m = vi.hoisted(() => ({
  guestFindFirst: vi.fn(),
  guestFindMany: vi.fn(async (_args?: unknown): Promise<unknown[]> => []),
  guestUpdate: vi.fn(async () => ({})),
  guestUpsert: vi.fn(),
  guestCreate: vi.fn(async (_args?: unknown): Promise<unknown> => ({ id: "g-new" })),
  healthFindMany: vi.fn(async (_args?: unknown): Promise<unknown[]> => []),
  enquiryCreate: vi.fn(async (_args?: unknown): Promise<unknown> => ({ id: "e-kin", stage: "new_lead" })),
  enquiryUpdate: vi.fn(async () => ({})),
  activityCreate: vi.fn(async () => ({})),
  createEnquiry: vi.fn(),
  createHealthRecord: vi.fn(async (_input?: unknown) => ({})),
  routeMedicalForm: vi.fn(async () => ({ assignee: null, reassignExisting: false })),
}));

vi.mock("./prisma", () => ({
  prisma: {
    guest: { findFirst: m.guestFindFirst, findMany: m.guestFindMany, update: m.guestUpdate, upsert: m.guestUpsert, create: m.guestCreate },
    healthProfile: { findMany: m.healthFindMany },
    enquiry: { update: m.enquiryUpdate, findUnique: vi.fn(), create: m.enquiryCreate },
    activity: { create: m.activityCreate },
  },
}));
vi.mock("./logger", () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
vi.mock("./enquiry-service", () => ({ createEnquiry: m.createEnquiry, resolveAutoAssignee: vi.fn(async () => null) }));
vi.mock("./health-ingest", () => ({ createHealthRecordFromForm: m.createHealthRecord }));
vi.mock("./lead-assignment", () => ({ routeMedicalForm: m.routeMedicalForm }));
vi.mock("./tasks", () => ({ createDoctorReviewTask: vi.fn(async () => {}), reassignTasksForEnquiry: vi.fn(async () => {}) }));
vi.mock("./tags-service", () => ({ syncEnquiryTags: vi.fn(async () => {}) }));
vi.mock("./enquiries", () => ({ reviveEnquiryIfDeleted: vi.fn(async () => {}) }));
vi.mock("./guest-revive", () => ({ reviveGuestIfDeleted: vi.fn(async () => {}) }));

import { resolveMedicalFormGuest } from "./inbound-mail";
import type { MedicalFormSubmission } from "./medical-form-parser";

const form = (over: Partial<MedicalFormSubmission["contact"]> = {}): MedicalFormSubmission =>
  ({
    contact: {
      fullName: "Vansee Modugula",
      phone: "+919987526627",
      email: "v@example.com",
      city: null,
      gender: "female",
      dateOfBirth: null,
      fatherSpouseName: null,
      heardAboutUs: null,
      consultationPreference: null,
      ...over,
    },
    health: {},
  }) as unknown as MedicalFormSubmission;

const onFile = (enquiries: Array<{ id: string; stage: string; deletedAt: Date | null }>, fullName = "Vamsee Modugula") => ({
  id: "g1", fullName, deletedAt: null, email: null, city: null, gender: null, dateOfBirth: null, enquiries,
});

const created = (isReturning: boolean) => ({
  enquiry: { id: "e-new", stage: "new_lead", guest: { id: "g1", fullName: "Vamsee Modugula" } },
  returning: { isReturning },
});

beforeEach(() => {
  vi.clearAllMocks();
  m.guestFindMany.mockResolvedValue([]);
  m.healthFindMany.mockResolvedValue([]);
  m.routeMedicalForm.mockResolvedValue({ assignee: null, reassignExisting: false });
});

describe("a screening form from a guest who is on file but has no enquiry", () => {
  it("opens a lead for them and sends it to the doctor", async () => {
    m.guestFindFirst.mockResolvedValueOnce(onFile([]));
    m.createEnquiry.mockResolvedValueOnce(created(true));

    const r = await resolveMedicalFormGuest(form(), "<m1>");

    expect(m.createEnquiry).toHaveBeenCalledTimes(1);
    expect(m.createEnquiry.mock.calls[0][0]).toMatchObject({ phone: "+919987526627", source: "pre_arrival" });
    expect(m.enquiryUpdate).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: "e-new" }, data: expect.objectContaining({ stage: "doctor_consultation" }) }),
    );
    expect(r).toEqual({ guestId: "g1", enquiryId: "e-new", needsReview: false, openedLead: true });
  });

  it("still saves the health record", async () => {
    m.guestFindFirst.mockResolvedValueOnce(onFile([]));
    m.createEnquiry.mockResolvedValueOnce(created(true));
    await resolveMedicalFormGuest(form(), "<m1>");
    expect(m.createHealthRecord).toHaveBeenCalledTimes(1);
  });

  it("notes whose form it is when the phone belongs to somebody else", async () => {
    // "Suchita" is a nickname here: the earlier forms on the card say so.
    m.guestFindFirst.mockResolvedValueOnce(onFile([], "Suchita"));
    m.healthFindMany.mockResolvedValueOnce([{ subjectName: "Chitra Raghunathan" }]);
    m.createEnquiry.mockResolvedValueOnce(created(true));
    await resolveMedicalFormGuest(form({ fullName: "Chitra Raghunathan" }), "<m1>");
    const note = m.createEnquiry.mock.calls[0][0].note as string;
    expect(note).toContain("Screening form filled in for Chitra Raghunathan");
    expect(note).toContain("Suchita");
  });

  it("adds no such note when the names agree, however they are spelled out", async () => {
    m.guestFindFirst.mockResolvedValueOnce(onFile([], "vansee  MODUGULA"));
    m.createEnquiry.mockResolvedValueOnce(created(true));
    await resolveMedicalFormGuest(form(), "<m1>");
    expect(m.createEnquiry.mock.calls[0][0].note ?? "").not.toContain("filled in for");
  });

  it("flags the message for review, rather than dropping it, if the lead cannot be created", async () => {
    m.guestFindFirst.mockResolvedValueOnce(onFile([]));
    m.createEnquiry.mockRejectedValueOnce(new Error("db down"));
    const r = await resolveMedicalFormGuest(form(), "<m1>");
    expect(r).toEqual({ guestId: "g1", needsReview: true });
    expect(m.createHealthRecord).toHaveBeenCalledTimes(1);
  });
});

describe("a screening form from a guest who already has a lead", () => {
  it("does not open a second one", async () => {
    m.guestFindFirst.mockResolvedValueOnce(onFile([{ id: "e-old", stage: "payment_received", deletedAt: null }]));
    const r = await resolveMedicalFormGuest(form(), "<m1>");
    expect(m.createEnquiry).not.toHaveBeenCalled();
    expect(r).toEqual({ guestId: "g1", enquiryId: "e-old", needsReview: false });
  });

  it("still pulls an earlier-stage lead across to the doctor", async () => {
    m.guestFindFirst.mockResolvedValueOnce(onFile([{ id: "e-old", stage: "pricing_shared", deletedAt: null }]));
    await resolveMedicalFormGuest(form(), "<m1>");
    expect(m.createEnquiry).not.toHaveBeenCalled();
    expect(m.enquiryUpdate).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: "e-old" }, data: expect.objectContaining({ stage: "doctor_consultation" }) }),
    );
  });
});

describe("a screening form from a phone we have never seen", () => {
  it("opens a lead, as before, and welcomes a brand-new guest", async () => {
    m.guestFindFirst.mockResolvedValueOnce(null);
    m.createEnquiry.mockResolvedValueOnce(created(false));
    const r = await resolveMedicalFormGuest(form(), "<m1>");
    expect(m.createEnquiry).toHaveBeenCalledTimes(1);
    expect(r).toMatchObject({ guestId: "g1", enquiryId: "e-new", needsReview: false, welcomeTo: "v@example.com" });
  });
});

/**
 * A father and daughter shared one phone and email; both screening forms landed
 * on her single card. A form for somebody else gets a card of its own.
 */
describe("a screening form for a different person on a shared phone", () => {
  const owner = (over: Record<string, unknown> = {}) => ({
    ...onFile([{ id: "e-owner", stage: "booking_confirmed", deletedAt: null }], "Archana Bhattaram"),
    id: "g-owner",
    email: "archana@example.com",
    gender: "female",
    dateOfBirth: new Date("1985-12-09"),
    ...over,
  });
  const father = (over: Partial<MedicalFormSubmission["contact"]> = {}) =>
    form({ fullName: "Suryaprakash Bhattaram", gender: "male", dateOfBirth: "1955-07-01", email: "archana@example.com", ...over });
  const splitResult = {
    enquiry: { id: "e-father", stage: "new_lead", guest: { id: "g-father", fullName: "Suryaprakash Bhattaram" } },
    returning: { isReturning: false },
  };

  it("opens a separate guest and lead, with neither the phone nor the owner's email, and sends it to the doctor", async () => {
    // The second lookup is for who holds the email on the form.
    m.guestFindFirst.mockResolvedValueOnce(owner()).mockResolvedValueOnce({ id: "g-owner" });
    m.createEnquiry.mockResolvedValueOnce(splitResult);

    const r = await resolveMedicalFormGuest(father(), "<m2>");

    const input = m.createEnquiry.mock.calls[0][0];
    expect(input.phone).toBeUndefined();
    expect(input.email).toBeUndefined();
    expect(input.fullName).toBe("Suryaprakash Bhattaram");
    expect(input.note).toContain("Shares the phone number +919987526627");
    expect(input.note).toContain("Archana Bhattaram");
    expect(m.guestUpdate).toHaveBeenCalledWith({
      where: { id: "g-father" },
      data: { customFields: { sharedContactOf: "g-owner", sharedPhone: "+919987526627" } },
    });
    expect(m.enquiryUpdate).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: "e-father" }, data: expect.objectContaining({ stage: "doctor_consultation" }) }),
    );
    expect(r).toEqual({ guestId: "g-father", enquiryId: "e-father", needsReview: false, openedLead: true });
  });

  it("files the health record on the new person, not on the card that owns the phone", async () => {
    m.guestFindFirst.mockResolvedValueOnce(owner());
    m.createEnquiry.mockResolvedValueOnce(splitResult);
    await resolveMedicalFormGuest(father(), "<m2>");
    expect(m.createHealthRecord).toHaveBeenCalledTimes(1);
    expect(m.createHealthRecord.mock.calls[0][0]).toMatchObject({ guestId: "g-father", subjectName: "Suryaprakash Bhattaram" });
  });

  it("leaves the owner's lead where it was", async () => {
    m.guestFindFirst.mockResolvedValueOnce(owner());
    m.createEnquiry.mockResolvedValueOnce(splitResult);
    await resolveMedicalFormGuest(father(), "<m2>");
    expect(m.enquiryUpdate).not.toHaveBeenCalledWith(expect.objectContaining({ where: { id: "e-owner" } }));
  });

  it("sends that person's next form to the card their first one opened", async () => {
    m.guestFindFirst.mockResolvedValueOnce(owner());
    m.guestFindMany.mockResolvedValueOnce([
      { ...onFile([{ id: "e-father", stage: "doctor_consultation", deletedAt: null }], "Suryaprakash Bhattaram"), id: "g-father" },
    ]);
    const r = await resolveMedicalFormGuest(father(), "<m3>");
    expect(m.createEnquiry).not.toHaveBeenCalled();
    expect(m.createHealthRecord.mock.calls[0][0]).toMatchObject({ guestId: "g-father" });
    expect(r).toEqual({ guestId: "g-father", enquiryId: "e-father", needsReview: false });
  });

  it("never gives the household member the owner's email", async () => {
    m.guestFindFirst.mockResolvedValueOnce(owner()).mockResolvedValueOnce({ id: "g-owner" });
    m.guestFindMany.mockResolvedValueOnce([
      { ...onFile([{ id: "e-father", stage: "doctor_consultation", deletedAt: null }], "Suryaprakash Bhattaram"), id: "g-father" },
    ]);
    await resolveMedicalFormGuest(father(), "<m3>");
    const data = (m.guestUpdate.mock.calls[0] as unknown as [{ data: Record<string, unknown> }])[0].data;
    expect(data.email).toBeUndefined();
  });

  it("splits two people of one gender and age, and gives the second their own email", async () => {
    // Lalli's form on Manisha's number: nothing but the name to tell them apart.
    m.guestFindFirst.mockResolvedValueOnce(owner({ fullName: "Manisha E", email: null, dateOfBirth: null }));
    m.createEnquiry.mockResolvedValueOnce(splitResult);
    const r = await resolveMedicalFormGuest(
      form({ fullName: "Lalli Venkatakrishnan", gender: "female", email: "lalli@example.com" }),
      "<m2>",
    );
    expect(m.createEnquiry.mock.calls[0][0]).toMatchObject({ fullName: "Lalli Venkatakrishnan", email: "lalli@example.com" });
    expect(m.createEnquiry.mock.calls[0][0].phone).toBeUndefined();
    expect(m.guestUpdate).not.toHaveBeenCalledWith(expect.objectContaining({ where: { id: "g-owner" } }));
    expect(r).toMatchObject({ openedLead: true });
  });

  it("does not take an email another card holds onto the owner's card", async () => {
    m.guestFindFirst.mockResolvedValueOnce(owner({ email: null })).mockResolvedValueOnce({ id: "g-other" });
    await resolveMedicalFormGuest(form({ fullName: "Archana Bhattaram", email: "taken@example.com" }), "<m2>");
    const data = (m.guestUpdate.mock.calls[0] as unknown as [{ data: Record<string, unknown> }])[0].data;
    expect(data.email).toBeUndefined();
  });

  it("falls back to the shared card, rather than losing the form, if the new lead cannot be made", async () => {
    m.guestFindFirst.mockResolvedValueOnce(owner());
    m.createEnquiry.mockRejectedValueOnce(new Error("db down"));
    const r = await resolveMedicalFormGuest(father(), "<m2>");
    expect(m.createHealthRecord).toHaveBeenCalledTimes(1);
    expect(r).toMatchObject({ guestId: "g-owner", enquiryId: "e-owner" });
  });
});

/**
 * Aruna Elimineti and Srinath Lingamdinne filled in forms on one phone. Nothing
 * on the forms contradicted (no dates of birth), so the old rule kept both on
 * Aruna's card. The card's own earlier form naming somebody else is enough.
 */
describe("two people on one phone whose forms do not contradict each other", () => {
  const owner = () => ({
    ...onFile([{ id: "e-owner", stage: "converted", deletedAt: null }], "Aruna Rani Elimineti"),
    id: "g-owner",
    gender: null,
    dateOfBirth: null,
  });
  const srinath = form({ fullName: "Srinath Lingamdinne", gender: null, dateOfBirth: null, email: "a@example.com" });
  const result = {
    enquiry: { id: "e-srinath", stage: "new_lead", guest: { id: "g-srinath", fullName: "Srinath Lingamdinne" } },
    returning: { isReturning: false },
  };

  it("gives the second person a card of their own when the card's earlier form names somebody else", async () => {
    m.guestFindFirst.mockResolvedValueOnce(owner());
    m.healthFindMany.mockResolvedValueOnce([{ subjectName: "Aruna Elimineti" }]);
    m.createEnquiry.mockResolvedValueOnce(result);
    const r = await resolveMedicalFormGuest(srinath, "<m-s>");
    expect(r).toMatchObject({ guestId: "g-srinath", enquiryId: "e-srinath", openedLead: true });
    expect(m.createHealthRecord.mock.calls[0][0]).toMatchObject({ guestId: "g-srinath", subjectName: "Srinath Lingamdinne" });
  });

  it("splits a different name when there is no earlier form to compare", async () => {
    m.guestFindFirst.mockResolvedValueOnce(owner());
    m.healthFindMany.mockResolvedValueOnce([]);
    m.createEnquiry.mockResolvedValueOnce(result);
    const r = await resolveMedicalFormGuest(srinath, "<m-s>");
    expect(r).toMatchObject({ guestId: "g-srinath", openedLead: true });
  });

  it("does not split when the earlier form names the same person under a longer spelling", async () => {
    m.guestFindFirst.mockResolvedValueOnce(owner());
    m.healthFindMany.mockResolvedValueOnce([{ subjectName: "Srinath L" }]);
    const r = await resolveMedicalFormGuest(srinath, "<m-s>");
    expect(m.createEnquiry).not.toHaveBeenCalled();
    expect(r).toMatchObject({ guestId: "g-owner" });
  });

  it("opens the lead for a household member whose first lead is missing, without a phone", async () => {
    m.guestFindFirst.mockResolvedValueOnce(owner());
    m.guestFindMany.mockResolvedValueOnce([{ ...onFile([], "Srinath Lingamdinne"), id: "g-srinath", phone: null }]);
    const r = await resolveMedicalFormGuest(srinath, "<m-s2>");
    expect(m.createEnquiry).not.toHaveBeenCalled(); // createEnquiry would open a stranger: no phone to find them by
    expect(m.enquiryCreate).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ guestId: "g-srinath" }) }));
    expect(r).toMatchObject({ guestId: "g-srinath", enquiryId: "e-kin", openedLead: true, needsReview: false });
  });
});

/** Forms before the 1 Aug cutoff are a health record and a guest, never a lead. */
describe("a form that must not open a lead (before the cutoff)", () => {
  it("files the record on a new guest and opens no lead for an unknown phone", async () => {
    m.guestFindFirst.mockResolvedValueOnce(null);
    const r = await resolveMedicalFormGuest(form(), "<old1>", { openLead: false });
    expect(m.createEnquiry).not.toHaveBeenCalled();
    expect(m.enquiryUpdate).not.toHaveBeenCalled();
    expect(m.guestCreate).toHaveBeenCalledTimes(1);
    expect(m.createHealthRecord.mock.calls[0][0]).toMatchObject({ guestId: "g-new", sourceMessageId: "<old1>" });
    expect(r).toEqual({ guestId: "g-new", needsReview: false });
  });

  it("files the record on a guest who is on file but has no lead, and still opens none", async () => {
    m.guestFindFirst.mockResolvedValueOnce(onFile([]));
    const r = await resolveMedicalFormGuest(form(), "<old2>", { openLead: false });
    expect(m.createEnquiry).not.toHaveBeenCalled();
    expect(m.createHealthRecord).toHaveBeenCalledTimes(1);
    expect(r).toEqual({ guestId: "g1", needsReview: false });
  });

  it("leaves an existing lead exactly where it is", async () => {
    m.guestFindFirst.mockResolvedValueOnce(onFile([{ id: "e-old", stage: "lost", deletedAt: null }]));
    const r = await resolveMedicalFormGuest(form(), "<old3>", { openLead: false });
    expect(m.enquiryUpdate).not.toHaveBeenCalled();
    expect(r).toEqual({ guestId: "g1", enquiryId: "e-old", needsReview: false });
  });

  it("gives a different person on the shared phone a guest of their own, but no lead", async () => {
    m.guestFindFirst.mockResolvedValueOnce({ ...onFile([{ id: "e-o", stage: "converted", deletedAt: null }], "Archana Bhattaram"), id: "g-owner", gender: "female" });
    const r = await resolveMedicalFormGuest(
      form({ fullName: "Suryaprakash Bhattaram", gender: "male" }),
      "<old4>",
      { openLead: false },
    );
    expect(m.createEnquiry).not.toHaveBeenCalled();
    expect(m.guestCreate).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ fullName: "Suryaprakash Bhattaram", customFields: expect.objectContaining({ sharedContactOf: "g-owner" }) }) }),
    );
    expect(r).toEqual({ guestId: "g-new", needsReview: false });
  });
});

/** A backfilled lead is history: no doctor-review task, and nobody's card is dragged backwards. */
describe("a historical form that does open a lead", () => {
  it("does not move or hand over a lead that already exists", async () => {
    m.guestFindFirst.mockResolvedValueOnce(onFile([{ id: "e-old", stage: "pricing_shared", deletedAt: null }]));
    await resolveMedicalFormGuest(form(), "<h1>", { historical: true });
    expect(m.enquiryUpdate).not.toHaveBeenCalled();
  });

  it("raises no doctor-review task for the lead it opens", async () => {
    const { createDoctorReviewTask } = await import("./tasks");
    m.guestFindFirst.mockResolvedValueOnce(null);
    m.createEnquiry.mockResolvedValueOnce(created(false));
    await resolveMedicalFormGuest(form(), "<h2>", { historical: true });
    expect(m.enquiryUpdate).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ stage: "doctor_consultation" }) }),
    );
    expect(createDoctorReviewTask).not.toHaveBeenCalled();
  });
});

describe("a complimentary doctor consultation form", () => {
  it("opens a Complimentary lead and files the record as complimentary", async () => {
    m.guestFindFirst.mockResolvedValueOnce(null);
    m.createEnquiry.mockResolvedValueOnce(created(false));
    await resolveMedicalFormGuest(form({ complimentary: true }), "<c1>");
    expect(m.createEnquiry.mock.calls[0][0]).toMatchObject({ source: "complimentary" });
    expect(m.createHealthRecord.mock.calls[0][0]).toMatchObject({ complimentary: true });
  });

  it("does so too for a household member whose lead is written directly", async () => {
    m.guestFindFirst.mockResolvedValueOnce({ ...onFile([{ id: "e-o", stage: "converted", deletedAt: null }], "Archana Bhattaram"), id: "g-owner" });
    m.guestFindMany.mockResolvedValueOnce([{ ...onFile([], "Vansee Modugula"), id: "g-kin", phone: null }]);
    await resolveMedicalFormGuest(form({ complimentary: true }), "<c2>");
    expect(m.enquiryCreate).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ source: "complimentary" }) }));
  });

  it("files a screening form as not complimentary", async () => {
    m.guestFindFirst.mockResolvedValueOnce(onFile([{ id: "e-old", stage: "new_lead", deletedAt: null }]));
    await resolveMedicalFormGuest(form(), "<s1>");
    expect(m.createHealthRecord.mock.calls[0][0]).toMatchObject({ complimentary: false });
  });
});
