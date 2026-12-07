/**
 * What a write to the health records may touch. A pre-arrival record received by
 * email is frozen apart from the care plan; a complimentary record is only ever
 * written by its id.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { emptyHealthRecord, type HealthRecord } from "@/lib/health";
import { decryptJson, encryptJson } from "@/lib/crypto";

const m = vi.hoisted(() => ({
  findMany: vi.fn(),
  findFirst: vi.fn(),
  findUnique: vi.fn(),
  create: vi.fn(async (_args?: unknown) => ({ id: "new" })),
  update: vi.fn(async (_args?: unknown) => ({ id: "r1" })),
  remove: vi.fn(),
  messages: vi.fn(async (_args?: unknown): Promise<unknown[]> => []),
}));

vi.mock("@/lib/prisma", () => ({
  prisma: {
    guest: { findFirst: vi.fn(async () => ({ id: "g1" })) },
    healthProfile: { findMany: m.findMany, findFirst: m.findFirst, findUnique: m.findUnique, create: m.create, update: m.update, delete: m.remove },
    message: { findMany: m.messages },
    activity: { create: vi.fn(async () => ({})) },
  },
}));
vi.mock("@/lib/api", async (original) => ({
  ...(await original<typeof import("@/lib/api")>()),
  requireSession: vi.fn(async () => ({ sub: "u1", name: "Tester", roles: ["ADMIN"] })),
}));
vi.mock("@/lib/health-ingest", () => ({ unflagIfNoLongerDuplicate: vi.fn() }));

import { DELETE, GET, PUT } from "./route";

process.env.HEALTH_ENCRYPTION_KEY = "ab".repeat(32);

const request = (method: string, body?: unknown, query = "") =>
  new NextRequest(`http://localhost/api/guests/g1/health${query}`, {
    method,
    ...(body ? { body: JSON.stringify(body), headers: { "content-type": "application/json" } } : {}),
  });
const params = { params: { id: "g1" } };

const received: HealthRecord = { ...emptyHealthRecord(), heightCm: "170", purposeOfVisit: "Weight Management" };

function row(over: { complimentary?: boolean; sourceMessageId?: string | null; data?: unknown } = {}) {
  const blob = encryptJson(over.data ?? received);
  return {
    id: "r1", guestId: "g1", subjectName: "Asha", hasDuplicate: false, updatedAt: new Date(),
    complimentary: over.complimentary ?? false,
    sourceMessageId: over.sourceMessageId === undefined ? "<form-1>" : over.sourceMessageId,
    encryptedData: blob.ciphertext, iv: blob.iv, authTag: blob.authTag,
  };
}

const saved = () => {
  const { data } = (m.update.mock.calls[0] as unknown as [{ data: { encryptedData: Buffer; iv: Buffer; authTag: Buffer } }])[0];
  return decryptJson({ ciphertext: data.encryptedData, iv: data.iv, authTag: data.authTag }) as HealthRecord;
};

const holds = (r: ReturnType<typeof row>) => {
  m.findFirst.mockResolvedValue({ id: r.id });
  m.findUnique.mockResolvedValue(r);
  m.findMany.mockResolvedValue([r]);
};

const put = (body: HealthRecord, query = "?recordId=r1") => PUT(request("PUT", body, query), params);

beforeEach(() => vi.clearAllMocks());

describe("a pre-arrival record received by email", () => {
  it("takes a change to the care plan", async () => {
    holds(row());
    const res = await put({ ...received, dietNotes: "Light dinners", doctorNotes: "Review in a week" });
    expect(res.status).toBe(200);
    expect(saved()).toEqual({ ...received, dietNotes: "Light dinners", doctorNotes: "Review in a week" });
  });

  it("refuses a change to anything the guest sent, saving none of it", async () => {
    holds(row());
    const res = await put({ ...received, heightCm: "180", doctorNotes: "x" });
    expect(res.status).toBe(409);
    expect(m.update).not.toHaveBeenCalled();
  });

  it("cannot be replaced when it no longer reads, even if acknowledged", async () => {
    holds(row({ data: { heightCm: 170 } }));
    const res = await put(emptyHealthRecord(), "?recordId=r1&acknowledgeSchemaMismatch=true");
    expect(res.status).toBe(409);
    expect(m.update).not.toHaveBeenCalled();
  });

  it("is sent to the screen with the email it came from", async () => {
    holds(row());
    m.messages.mockResolvedValueOnce([{
      messageId: "<form-1>", createdAt: new Date(), subject: "New Lead: Pre-Booking Guest Medical Screening Form",
      body: "First Name Asha\nLast Name Test\nFather/Spouse name Ravi\nMobile Number +919800000001\n",
    }]);
    const json = await (await GET(request("GET"), params)).json();
    const [record] = (json.data ?? json).records;
    expect(record.frozen).toBe(true);
    expect(record.formEmail.text).toContain("Father/Spouse name Ravi");
    expect(record.formEmail.details).toContainEqual({ label: "Father / spouse name", value: "Ravi" });
  });
});

describe("records that stay editable", () => {
  it.each([
    ["one typed into the CRM", { sourceMessageId: null }],
    ["a complimentary one", { complimentary: true }],
  ])("%s", async (_name, over) => {
    holds(row(over));
    const res = await put({ ...received, heightCm: "180" });
    expect(res.status).toBe(200);
    expect(saved().heightCm).toBe("180");
  });
});

describe("a guest whose only record is complimentary", () => {
  beforeEach(() => {
    m.findMany.mockImplementation(async ({ where }: { where: { complimentary?: boolean } }) =>
      where.complimentary === false ? [] : [{ id: "c1" }],
    );
  });

  it("gets a new pre-arrival record on a save with no record id", async () => {
    const res = await put(emptyHealthRecord(), "");
    expect(res.status).toBe(200);
    expect(m.create).toHaveBeenCalledTimes(1);
    expect(m.update).not.toHaveBeenCalled();
  });

  it("loses nothing to a delete with no record id", async () => {
    await DELETE(request("DELETE"), params);
    expect(m.remove).not.toHaveBeenCalled();
  });
});
