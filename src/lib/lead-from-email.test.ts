import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  messageFindUnique: vi.fn(),
  messageFindMany: vi.fn(),
  messageUpdate: vi.fn(async () => ({})),
  enquiryFindUnique: vi.fn(),
  activityCreate: vi.fn(async () => ({})),
  resolveForm: vi.fn(),
  resolveKnown: vi.fn(),
}));

vi.mock("./prisma", () => ({
  prisma: {
    message: { findUnique: m.messageFindUnique, findMany: m.messageFindMany, update: m.messageUpdate },
    enquiry: { findUnique: m.enquiryFindUnique },
    activity: { create: m.activityCreate },
  },
}));
vi.mock("./logger", () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
vi.mock("./enquiries", () => ({ reviveEnquiryIfDeleted: vi.fn(async () => {}) }));
vi.mock("./inbound-mail", () => ({ resolveMedicalFormGuest: m.resolveForm, resolveKnownSender: m.resolveKnown }));
vi.mock("./api", () => ({
  ApiError: class ApiError extends Error {
    constructor(public code: string, message: string, public status = 400) {
      super(message);
    }
  },
}));

import { createLeadFromEmail, createLeadFromLatestEmail } from "./lead-from-email";

const actor = { sub: "u1", name: "Front Office", role: "RECEPTION" };

const FORM_BODY = `First Name
Aruna
Last Name
Test
Mobile Number
+919000011111
Email
a@example.com`;

const message = (over: Record<string, unknown> = {}) => ({
  id: "m1",
  channel: "email",
  direction: "inbound",
  deletedAt: null,
  subject: "New Lead: Pre-Booking Guest Medical Screening Form",
  body: FORM_BODY,
  messageId: "<form-1@trewellness.in>",
  fromEmail: "wp@trewellness.in",
  guestId: "g1",
  enquiryId: null,
  guest: { id: "g1", fullName: "Aruna Test", phone: "+919000011111", deletedAt: null, enquiries: [] },
  ...over,
});

beforeEach(() => {
  vi.clearAllMocks();
  m.messageUpdate.mockResolvedValue({});
});

describe("create lead from this email", () => {
  it("opens the lead for a screening form, files the email on it, and says so in the timeline", async () => {
    m.messageFindUnique.mockResolvedValueOnce(message());
    m.resolveForm.mockResolvedValueOnce({ guestId: "g1", enquiryId: "e1", needsReview: false, openedLead: true });

    const r = await createLeadFromEmail("m1", actor);

    expect(r).toEqual({ guestId: "g1", enquiryId: "e1", created: true });
    // The form is read as a form, keyed by its own Message-ID, and never moves somebody else's lead.
    expect(m.resolveForm).toHaveBeenCalledWith(
      expect.objectContaining({ contact: expect.objectContaining({ fullName: "Aruna Test", phone: "+919000011111" }) }),
      "<form-1@trewellness.in>",
      { openLead: true, touchExistingLead: false },
    );
    expect(m.messageUpdate).toHaveBeenCalledWith({
      where: { id: "m1" },
      data: { guestId: "g1", enquiryId: "e1", needsReview: false },
    });
    expect(m.activityCreate).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ actionType: "lead_from_email", enquiryId: "e1", actorSub: "u1" }) }),
    );
  });

  it("is idempotent: an email already on a live lead returns it and changes nothing", async () => {
    m.messageFindUnique.mockResolvedValueOnce(message({ enquiryId: "e9" }));
    m.enquiryFindUnique.mockResolvedValueOnce({ id: "e9", guestId: "g1", stage: "new_lead", deletedAt: null });

    const r = await createLeadFromEmail("m1", actor);

    expect(r).toEqual({ guestId: "g1", enquiryId: "e9", created: false });
    expect(m.resolveForm).not.toHaveBeenCalled();
    expect(m.messageUpdate).not.toHaveBeenCalled();
    expect(m.activityCreate).not.toHaveBeenCalled();
  });

  it("re-opens when the attached lead was lost", async () => {
    m.messageFindUnique.mockResolvedValueOnce(message({ enquiryId: "e9" }));
    m.enquiryFindUnique.mockResolvedValueOnce({ id: "e9", guestId: "g1", stage: "lost", deletedAt: null });
    m.resolveForm.mockResolvedValueOnce({ guestId: "g1", enquiryId: "e9", needsReview: false });
    const r = await createLeadFromEmail("m1", actor);
    expect(m.resolveForm).toHaveBeenCalledTimes(1);
    expect(r.enquiryId).toBe("e9");
  });

  it("files the email on the person the form names, which can be another guest on a shared phone", async () => {
    m.messageFindUnique.mockResolvedValueOnce(message());
    m.resolveForm.mockResolvedValueOnce({ guestId: "g-kin", enquiryId: "e-kin", needsReview: false, openedLead: true });
    const r = await createLeadFromEmail("m1", actor);
    expect(r.guestId).toBe("g-kin");
    expect(m.messageUpdate).toHaveBeenCalledWith({
      where: { id: "m1" },
      data: { guestId: "g-kin", enquiryId: "e-kin", needsReview: false },
    });
  });

  it("opens a lead for the guest of an ordinary email, reusing the open one if there is one", async () => {
    m.messageFindUnique.mockResolvedValueOnce(message({ subject: "Question about a stay", body: "Hello, is there a room in December?" }));
    m.resolveKnown.mockResolvedValueOnce({ guestId: "g1", enquiryId: "e-new", needsReview: false });
    const r = await createLeadFromEmail("m1", actor);
    expect(m.resolveForm).not.toHaveBeenCalled();
    expect(r).toEqual({ guestId: "g1", enquiryId: "e-new", created: true });
  });

  it("reports a failure rather than a lead that was not made", async () => {
    m.messageFindUnique.mockResolvedValueOnce(message());
    m.resolveForm.mockResolvedValueOnce({ guestId: "g1", needsReview: true });
    await expect(createLeadFromEmail("m1", actor)).rejects.toMatchObject({ code: "LEAD_NOT_CREATED" });
    expect(m.messageUpdate).not.toHaveBeenCalled();
  });

  it("refuses an email that is not a received email", async () => {
    m.messageFindUnique.mockResolvedValueOnce(message({ direction: "outbound" }));
    await expect(createLeadFromEmail("m1", actor)).rejects.toMatchObject({ code: "BAD_REQUEST" });
    m.messageFindUnique.mockResolvedValueOnce(null);
    await expect(createLeadFromEmail("nope", actor)).rejects.toMatchObject({ code: "NOT_FOUND" });
  });
});

describe("create lead for a guest from their latest email", () => {
  it("prefers a screening form over a newer ordinary email", async () => {
    m.messageFindMany.mockResolvedValueOnce([
      { id: "newer", subject: "Thanks!", body: "thank you" },
      { id: "form", subject: "New Lead: Pre-Booking Guest Medical Screening Form", body: FORM_BODY },
    ]);
    m.messageFindUnique.mockResolvedValueOnce(message({ id: "form" }));
    m.resolveForm.mockResolvedValueOnce({ guestId: "g1", enquiryId: "e1", needsReview: false, openedLead: true });
    await createLeadFromLatestEmail("g1", actor);
    expect(m.messageFindUnique).toHaveBeenCalledWith(expect.objectContaining({ where: { id: "form" } }));
  });

  it("says so when the guest has no received email", async () => {
    m.messageFindMany.mockResolvedValueOnce([]);
    await expect(createLeadFromLatestEmail("g1", actor)).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });
});
