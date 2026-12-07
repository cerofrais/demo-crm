/**
 * Clinical forms and pre-arrival records have separate permissions, so a role
 * given only the forms must get nothing out of the records through them.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createForm, listGuestForms } from "./service";
import { setPermissionOverrides } from "../rbac";
import { prisma } from "@/lib/prisma";

vi.mock("@/lib/prisma", () => ({
  prisma: {
    guest: { findFirst: vi.fn() },
    stay: { findMany: vi.fn(async () => []) },
    healthProfile: { findMany: vi.fn(async () => []) },
    clinicalForm: { create: vi.fn() },
    activity: { create: vi.fn() },
  },
}));
vi.mock("@/lib/logger", () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));

// A throwaway key for this test only.
process.env.HEALTH_ENCRYPTION_KEY = "ab".repeat(32);

const guest = {
  id: "g1", fullName: "Asha Rao", uhid: null, phone: null, email: null, gender: null, dateOfBirth: null,
  healthProfiles: [{ subjectName: "Vikram Rao" }], clinicalForms: [],
};
const actor = { sub: "u1", name: "Tester", roles: ["STAFF" as const] };

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(prisma.guest.findFirst).mockResolvedValue(guest as never);
  vi.mocked(prisma.clinicalForm.create).mockImplementation((async ({ data }: { data: Record<string, unknown> }) => ({
    ...data, id: "f1", status: "draft", completedAt: null, completedByName: null,
    createdAt: new Date(), updatedAt: new Date(), _count: { attachments: 0, revisions: 0 },
  })) as never);
});

describe("clinical forms without the pre-arrival permission", () => {
  beforeEach(() => setPermissionOverrides({ STAFF: ["clinical.view", "clinical.edit"] }));

  it("says nothing about the guest's pre-arrival records", async () => {
    const { guest: shown } = await listGuestForms("g1", ["STAFF"]);
    expect(shown.preArrivalCount).toBe(0);
    expect(shown.otherPeopleOnCard).toEqual([]);
  });

  it("starts a form without reading them", async () => {
    await createForm({ guestId: "g1", formType: "guest_admission", source: "software" }, actor as never);
    expect(prisma.healthProfile.findMany).not.toHaveBeenCalled();
    expect(prisma.clinicalForm.create).toHaveBeenCalled();
  });
});

describe("clinical forms with the pre-arrival permission", () => {
  beforeEach(() => setPermissionOverrides({ STAFF: ["clinical.view", "clinical.edit", "health.view"] }));

  it("shows who else the card holds records for, and prefills from them", async () => {
    const { guest: shown } = await listGuestForms("g1", ["STAFF"]);
    expect(shown.preArrivalCount).toBe(1);
    expect(shown.otherPeopleOnCard).toEqual(["Vikram Rao"]);
    await createForm({ guestId: "g1", formType: "guest_admission", source: "software" }, actor as never);
    expect(prisma.healthProfile.findMany).toHaveBeenCalled();
  });
});
