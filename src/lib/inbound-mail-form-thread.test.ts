import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ParsedMail } from "mailparser";

/**
 * A screening-form notification that carries threading headers, or that was
 * forwarded again, must still be read as a form. The thread match used to run
 * first and file it on whoever the earlier message in that thread belonged to —
 * no health record, no lead for the person the form names.
 */
const m = vi.hoisted(() => ({
  messageFindFirst: vi.fn(),
  guestFindFirst: vi.fn(async (): Promise<unknown> => null),
  guestFindMany: vi.fn(async (): Promise<unknown[]> => []),
  createEnquiry: vi.fn(),
  createHealthRecord: vi.fn(async () => ({})),
}));

vi.mock("./prisma", () => ({
  prisma: {
    message: { findFirst: m.messageFindFirst },
    guest: { findFirst: m.guestFindFirst, findMany: m.guestFindMany, update: vi.fn(async () => ({})), upsert: vi.fn() },
    healthProfile: { findMany: vi.fn(async () => []) },
    enquiry: { update: vi.fn(async () => ({})), findUnique: vi.fn() },
    activity: { create: vi.fn(async () => ({})) },
  },
}));
vi.mock("./logger", () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
vi.mock("./enquiry-service", () => ({ createEnquiry: m.createEnquiry, resolveAutoAssignee: vi.fn(async () => null) }));
vi.mock("./health-ingest", () => ({ createHealthRecordFromForm: m.createHealthRecord }));
vi.mock("./lead-assignment", () => ({ routeMedicalForm: vi.fn(async () => ({ assignee: null, reassignExisting: false })) }));
vi.mock("./tasks", () => ({ createDoctorReviewTask: vi.fn(async () => {}), reassignTasksForEnquiry: vi.fn(async () => {}) }));
vi.mock("./tags-service", () => ({ syncEnquiryTags: vi.fn(async () => {}) }));
vi.mock("./enquiries", () => ({ reviveEnquiryIfDeleted: vi.fn(async () => {}) }));
vi.mock("./guest-revive", () => ({ reviveGuestIfDeleted: vi.fn(async () => {}) }));

import { resolveGuestId } from "./inbound-mail";

const FORM = `First Name
Sneha
Last Name
Reddy
Mobile Number
+919000022222
Email
sneha@example.com`;

const mailbox = { id: "sales" } as never;
const SUBJECT = "New Lead: Pre-Booking Guest Medical Screening Form";
const parsed = (over: Partial<ParsedMail>): ParsedMail =>
  ({ subject: SUBJECT, messageId: "<new@trewellness.in>", inReplyTo: "<earlier@trewellness.in>", references: ["<earlier@trewellness.in>"], ...over }) as ParsedMail;

beforeEach(() => {
  vi.clearAllMocks();
  m.messageFindFirst.mockResolvedValue({ guestId: "g-earlier", enquiryId: "e-earlier" });
  m.guestFindFirst.mockResolvedValue(null);
  m.createEnquiry.mockResolvedValue({
    enquiry: { id: "e-new", stage: "new_lead", guest: { id: "g-new", fullName: "Sneha Reddy" } },
    returning: { isReturning: false },
  });
});

describe("form notifications and the thread match", () => {
  it("reads a fresh form as a form even when it carries threading headers", async () => {
    const r = await resolveGuestId(mailbox, parsed({}), "wp@trewellness.in", FORM);
    expect(r.guestId).toBe("g-new");
    expect(m.createHealthRecord).toHaveBeenCalledTimes(1);
    expect(m.messageFindFirst).not.toHaveBeenCalled();
  });

  it("reads a forwarded form as a form", async () => {
    const quoted = FORM.split("\n").map((l) => `> ${l}`).join("\n");
    const r = await resolveGuestId(mailbox, parsed({ subject: `Fwd: ${SUBJECT}`, inReplyTo: undefined, references: undefined }), "front@trewellness.in", quoted);
    expect(r.guestId).toBe("g-new");
    expect(m.createHealthRecord).toHaveBeenCalledTimes(1);
  });

  it("still threads a REPLY onto the conversation it belongs to", async () => {
    const r = await resolveGuestId(mailbox, parsed({ subject: `Re: ${SUBJECT}` }), "guest@example.com", FORM);
    expect(r).toEqual({ guestId: "g-earlier", enquiryId: "e-earlier", needsReview: false });
    expect(m.createHealthRecord).not.toHaveBeenCalled();
  });

  it("threads an ordinary email with headers as before", async () => {
    const r = await resolveGuestId(mailbox, parsed({ subject: "Booking question" }), "guest@example.com", "hello");
    expect(r.guestId).toBe("g-earlier");
  });
});
