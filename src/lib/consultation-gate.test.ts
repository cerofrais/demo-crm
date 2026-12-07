/** What the doctor's decision lets a lead do, around the phone consultation. */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";
import { PATCH as moveStage } from "@/app/api/enquiries/[id]/stage/route";
import { PATCH as saveLead } from "@/app/api/enquiries/[id]/route";
import { POST as markDone } from "@/app/api/enquiries/[id]/consultation-done/route";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { PATCH as decide } from "@/app/api/enquiries/[id]/doctor-decision/route";
import { heldMove } from "./consultation-gate";
import { canMutateLeads, canWorkLeadStage } from "./rbac";

vi.mock("@/lib/auth", () => ({ auth: vi.fn() }));
vi.mock("@/lib/session-revocation", () => ({ isSessionRevoked: vi.fn(async () => null) }));
vi.mock("@/lib/prisma", () => ({
  prisma: {
    enquiry: { findUnique: vi.fn(), findFirst: vi.fn(), update: vi.fn() },
    guest: { findUnique: vi.fn(), findFirst: vi.fn(async () => null) },
    activity: { create: vi.fn() },
    task: { updateMany: vi.fn() },
  },
}));
vi.mock("@/lib/logger", () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));
vi.mock("@/lib/stage-visibility", () => ({ canViewStageNow: vi.fn(async () => true), canWorkStageNow: vi.fn(async () => true) }));
vi.mock("@/lib/stage-transition", () => ({ applyStageTransition: vi.fn() }));
vi.mock("@/lib/guest-visits", () => ({ affectsVisited: () => false, refreshGuestVisited: vi.fn() }));
vi.mock("@/lib/tags-service", () => ({ syncEnquiryTags: vi.fn(async () => []) }));
vi.mock("@/lib/tasks", () => {
  const same = async (e: unknown) => e;
  return { DOCTOR_REVIEW_TITLE_PREFIX: "Doctor review", reassignTasksForEnquiry: vi.fn(), deleteTasksForEnquiry: vi.fn(async () => {}), withRnrProgress: same, withLostRequestPending: same, withOpenTasks: same };
});
vi.mock("@/lib/enquiries", () => ({
  GUEST_WITH_HEALTH_COUNT: true,
  toEnquiryDTO: (e: unknown) => e,
  withCurrentAssigneeName: async (e: unknown) => e,
}));

const WAITING = {
  id: "e1",
  guestId: "g1",
  stage: "doctor_consultation",
  source: "pre_arrival",
  websiteForm: null,
  currency: "INR",
  intakeNotes: null,
  assignedToSub: "owner",
  assignedToName: "Zz Owner",
  linkGroupId: null,
  deletedAt: null,
  doctorDecision: "needs_phone_consult",
  consultationDoneAt: null,
};
const DONE = { ...WAITING, doctorDecision: "accepted", consultationDoneAt: new Date("2026-12-03T10:00:00Z") };

function on(lead: Record<string, unknown>) {
  vi.mocked(prisma.enquiry.findUnique).mockResolvedValue(lead as never);
  vi.mocked(prisma.enquiry.update).mockResolvedValue({ ...lead, guest: { id: "g1", fullName: "Zz" }, tags: [] } as never);
}
const signIn = (role: string) =>
  vi.mocked(auth).mockResolvedValue({ user: { sub: "user-1", name: "Zz User" }, roles: [role] } as never);
const request = (method: string, body: unknown) =>
  new NextRequest("http://test.local/api/enquiries/e1", { method, body: JSON.stringify(body) });
const params = { params: { id: "e1" } };
const move = (stage: string) => moveStage(request("PATCH", { stage }), params);

beforeEach(() => {
  vi.clearAllMocks();
  signIn("ADMIN");
  vi.mocked(prisma.guest.findUnique).mockResolvedValue({ fullName: "Zz", phone: null, email: null, city: null, gender: null } as never);
});

describe("moving a lead that waits for its phone consultation", () => {
  it.each(["payment_received", "booking_confirmed", "converted"])("refuses %s from the board and the edit form", async (stage) => {
    on(WAITING);
    const res = await move(stage);
    expect(res.status).toBe(409);
    expect((await res.json()).error.code).toBe("DOCTOR_HOLD");
    expect((await saveLead(request("PATCH", { stage }), params)).status).toBe(409);
    expect(prisma.enquiry.update).not.toHaveBeenCalled();
  });

  it("refuses it from an earlier column too, so stepping back is no way round", async () => {
    on({ ...WAITING, stage: "rnr" });
    expect((await move("payment_received")).status).toBe(409);
  });

  it.each(["rnr", "qualified", "non_leads"])("still lets it go to %s", async (stage) => {
    on(WAITING);
    expect((await move(stage)).status).toBe(200);
  });

  it("moves once the consultation is marked done", async () => {
    on(DONE);
    expect((await move("payment_received")).status).toBe(200);
  });

  it.each([null, new Date("2026-12-03T10:00:00Z")])("never moves forward once rejected (consultation done: %s)", async (at) => {
    on({ ...WAITING, doctorDecision: "rejected", consultationDoneAt: at });
    expect((await move("payment_received")).status).toBe(409);
    expect((await move("rnr")).status).toBe(200);
  });

  it("holds a linked lead that would carry the waiting one along", async () => {
    on({ ...DONE, linkGroupId: "grp" });
    vi.mocked(prisma.enquiry.findFirst).mockResolvedValue({ guest: { fullName: "Zz Partner" }, doctorDecision: "rejected" } as never);
    const res = await move("payment_received");
    expect(res.status).toBe(409);
    expect((await res.json()).error.message).toContain("Zz Partner");
  });

  it("leaves a lead already past the consultation alone", () => {
    expect(heldMove({ ...WAITING, stage: "payment_received" }, "booking_confirmed")).toBeNull();
  });

  it("does not hold a lead the doctor accepted", async () => {
    on({ ...WAITING, doctorDecision: "accepted" });
    expect((await move("payment_received")).status).toBe(200);
  });
});

describe("a doctor rejecting after the call", () => {
  it.each(["DOCTOR", "DOCTORADMIN"] as const)("%s can ask for Lost/Dead from Doctor Consultation", (role) => {
    expect(canMutateLeads([role]) && canWorkLeadStage([role], "doctor_consultation")).toBe(true);
  });
});

describe("marking the consultation done", () => {
  const mark = () => markDone(request("POST", {}), params);

  it("is the doctor's, is recorded, and accepts the lead", async () => {
    signIn("DOCTOR");
    on(WAITING);
    expect((await mark()).status).toBe(200);
    expect(vi.mocked(prisma.enquiry.update).mock.calls[0][0].data).toMatchObject({
      consultationDoneBySub: "user-1",
      doctorDecision: "accepted",
      doctorDecisionBySub: "user-1",
    });
    expect(vi.mocked(prisma.activity.create).mock.calls[0][0].data).toMatchObject({ actionType: "consultation_done" });
  });

  it.each(["SALES", "RECEPTION", "MANAGER"])("is refused to %s", async (role) => {
    signIn(role);
    on(WAITING);
    expect((await mark()).status).toBe(403);
    expect(prisma.enquiry.update).not.toHaveBeenCalled();
  });

  it("is refused when nothing is waiting", async () => {
    signIn("DOCTOR");
    on(DONE);
    expect((await mark()).status).toBe(400);
  });
});

describe("the doctor's decision after the call", () => {
  const record = (decision: string) => decide(request("PATCH", { decision }), params);
  const written = () => vi.mocked(prisma.enquiry.update).mock.calls[0][0].data;

  it.each(["accepted", "rejected"])("%s keeps the record that the consultation was held", async (decision) => {
    signIn("DOCTOR");
    on(DONE);
    expect((await record(decision)).status).toBe(200);
    expect(written()).toMatchObject({ doctorDecision: decision });
    expect(written()).not.toHaveProperty("consultationDoneAt");
  });

  it("asking for another consultation starts afresh", async () => {
    signIn("DOCTOR");
    on(DONE);
    await record("needs_phone_consult");
    expect(written()).toMatchObject({ consultationDoneAt: null });
  });
});
