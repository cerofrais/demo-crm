import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * An email from a guest we already have must reach the board: it joins the lead
 * they have open, and opens one if they have none (or only a Lost one).
 */
const m = vi.hoisted(() => ({ createEnquiry: vi.fn() }));

vi.mock("./prisma", () => ({ prisma: {} }));
vi.mock("./logger", () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
vi.mock("./enquiry-service", () => ({ createEnquiry: m.createEnquiry }));
vi.mock("./health-ingest", () => ({ createHealthRecordFromForm: vi.fn() }));
vi.mock("./lead-assignment", () => ({ routeMedicalForm: vi.fn() }));
vi.mock("./tasks", () => ({ createDoctorReviewTask: vi.fn(), reassignTasksForEnquiry: vi.fn() }));
vi.mock("./tags-service", () => ({ syncEnquiryTags: vi.fn() }));
vi.mock("./enquiries", () => ({ reviveEnquiryIfDeleted: vi.fn() }));
vi.mock("./guest-revive", () => ({ reviveGuestIfDeleted: vi.fn() }));

import { resolveKnownSender } from "./inbound-mail";

const guest = (enquiries: Array<{ id: string; stage: string; deletedAt?: Date | null }>) => ({
  id: "g1",
  fullName: "Asha Rao",
  phone: "+919900000000",
  enquiries: enquiries.map((e) => ({ deletedAt: null, ...e })),
});

beforeEach(() => {
  vi.clearAllMocks();
  m.createEnquiry.mockResolvedValue({ enquiry: { id: "e-new", guest: { id: "g1" } }, returning: { isReturning: true } });
});

describe("resolveKnownSender", () => {
  it("opens a lead for a guest with no enquiries", async () => {
    const r = await resolveKnownSender(guest([]), "a@x.com", "Dates?");
    expect(r).toEqual({ guestId: "g1", enquiryId: "e-new", needsReview: false });
    expect(m.createEnquiry).toHaveBeenCalledWith(
      expect.objectContaining({ fullName: "Asha Rao", email: "a@x.com", phone: "+919900000000", source: "email", note: "Inbound email: Dates?" }),
    );
  });

  it("attaches to the open lead and opens nothing", async () => {
    const r = await resolveKnownSender(guest([{ id: "e1", stage: "pricing_shared" }]), "a@x.com", "Hi");
    expect(r).toEqual({ guestId: "g1", enquiryId: "e1", needsReview: false });
    expect(m.createEnquiry).not.toHaveBeenCalled();
  });

  it("opens a new lead when the only lead is Lost", async () => {
    const r = await resolveKnownSender(guest([{ id: "e1", stage: "lost" }]), "a@x.com", null);
    expect(r.enquiryId).toBe("e-new");
    expect(m.createEnquiry).toHaveBeenCalledWith(expect.objectContaining({ note: "Inbound email" }));
  });

  it("prefers an open lead over a newer Lost one", async () => {
    const r = await resolveKnownSender(guest([{ id: "e2", stage: "lost" }, { id: "e1", stage: "qualified" }]), "a@x.com", "x");
    expect(r.enquiryId).toBe("e1");
    expect(m.createEnquiry).not.toHaveBeenCalled();
  });

  it("joins a Converted lead rather than opening a second card", async () => {
    const r = await resolveKnownSender(guest([{ id: "e1", stage: "converted" }]), "a@x.com", "x");
    expect(r.enquiryId).toBe("e1");
    expect(m.createEnquiry).not.toHaveBeenCalled();
  });

  it("keeps a Not-a-lead sender on that card instead of reopening", async () => {
    const r = await resolveKnownSender(guest([{ id: "e1", stage: "non_leads" }]), "a@x.com", "x");
    expect(r.enquiryId).toBe("e1");
    expect(m.createEnquiry).not.toHaveBeenCalled();
  });

  it("attaches to a soft-deleted lead (revived downstream) rather than duplicating it", async () => {
    const r = await resolveKnownSender(guest([{ id: "e1", stage: "qualified", deletedAt: new Date() }]), "a@x.com", "x");
    expect(r.enquiryId).toBe("e1");
    expect(m.createEnquiry).not.toHaveBeenCalled();
  });

  it("flags the message for review if the lead cannot be opened", async () => {
    m.createEnquiry.mockRejectedValue(new Error("db down"));
    const r = await resolveKnownSender(guest([]), "a@x.com", "x");
    expect(r).toEqual({ guestId: "g1", enquiryId: undefined, needsReview: true });
  });
});
