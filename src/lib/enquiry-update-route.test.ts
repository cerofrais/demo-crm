/** What saving a lead's details records on its activity. */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";
import { PATCH } from "@/app/api/enquiries/[id]/route";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";

vi.mock("@/lib/auth", () => ({ auth: vi.fn() }));
vi.mock("@/lib/session-revocation", () => ({ isSessionRevoked: vi.fn(async () => null) }));
vi.mock("@/lib/prisma", () => ({
  prisma: {
    enquiry: { findUnique: vi.fn(), update: vi.fn() },
    guest: { findUnique: vi.fn(), findFirst: vi.fn(async () => null) },
    activity: { create: vi.fn() },
  },
}));
vi.mock("@/lib/logger", () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));
vi.mock("@/lib/stage-visibility", () => ({ canViewStageNow: vi.fn(async () => true), canWorkStageNow: vi.fn(async () => true) }));
vi.mock("@/lib/tags-service", () => ({ syncEnquiryTags: vi.fn(async () => []) }));
vi.mock("@/lib/tasks", () => {
  const same = async (e: unknown) => e;
  return { reassignTasksForEnquiry: vi.fn(), withRnrProgress: same, withLostRequestPending: same, withOpenTasks: same };
});
vi.mock("@/lib/enquiries", () => ({
  GUEST_WITH_HEALTH_COUNT: true,
  toEnquiryDTO: (e: unknown) => e,
  withCurrentAssigneeName: async (e: unknown) => e,
}));

const LEAD = {
  id: "e1",
  guestId: "g1",
  stage: "new_lead",
  source: "complimentary",
  websiteForm: null,
  currency: "INR",
  intakeNotes: null,
  assignedToSub: null,
  deletedAt: null,
};

async function save(body: Record<string, unknown>, lead: Record<string, unknown> = {}) {
  vi.mocked(prisma.enquiry.findUnique).mockResolvedValue({ ...LEAD, ...lead } as never);
  vi.mocked(prisma.enquiry.update).mockResolvedValue({ ...LEAD, ...lead, guest: { id: "g1" } } as never);
  const req = new NextRequest("http://test.local/api/enquiries/e1", { method: "PATCH", body: JSON.stringify(body) });
  expect((await PATCH(req, { params: { id: "e1" } })).status).toBe(200);
  const logged = vi.mocked(prisma.activity.create).mock.calls[0]?.[0].data.metadata as { changes: string[] } | undefined;
  return { changes: logged?.changes ?? [], data: vi.mocked(prisma.enquiry.update).mock.calls[0][0].data };
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(auth).mockResolvedValue({ user: { sub: "user-1", name: "Test Admin" }, roles: ["ADMIN"] } as never);
  vi.mocked(prisma.guest.findUnique).mockResolvedValue({ fullName: "Zz", phone: null, email: null, city: null, gender: null } as never);
});

describe("saving a lead — notes", () => {
  it("records nothing when a lead with no notes is saved with an empty box", async () => {
    expect((await save({ intakeNotes: "" })).changes).toEqual([]);
  });

  it("records notes being written and cleared", async () => {
    expect((await save({ intakeNotes: "call after 5" })).changes).toEqual(["Notes updated"]);
    vi.mocked(prisma.activity.create).mockClear();
    expect((await save({ intakeNotes: "" }, { intakeNotes: "call after 5" })).changes).toEqual(["Notes updated"]);
  });
});

describe("saving a lead — source", () => {
  it("changes it and records the old and new one", async () => {
    const { changes, data } = await save({ sourceKey: "form:enquire-now", intakeNotes: "" });
    expect(changes).toEqual(["Source: Complimentary DC Form -> Enquire Now"]);
    expect(data).toMatchObject({ source: "website_form", websiteForm: "enquire-now" });
  });

  it("leaves it alone when it is not sent", async () => {
    const { data } = await save({ intakeNotes: "" });
    expect(data.source).toBeUndefined();
    expect(data.websiteForm).toBeUndefined();
  });
});
