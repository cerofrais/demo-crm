/**
 * What each lead delete really destroys, held against what its confirmation
 * says. Both run against a fake database that records every write.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { DELETE } from "@/app/api/enquiries/[id]/route";
import { hardDeleteLead } from "./deleted-leads";
import { LEAD_DELETION_RECORDS, LEAD_HARD_DELETE_DESTROYS } from "./hard-delete-guest";

const db = vi.hoisted(() => {
  const writes: { model: string; op: string; args: any }[] = [];
  const reads: Record<string, unknown> = {
    "enquiry.findUnique": {
      id: "lead-1",
      guestId: "guest-1",
      deletedAt: null,
      stage: "qualified",
      source: "website",
      campaignLabel: null,
      guest: { fullName: "Asha Sample", isBlocked: false },
      _count: { notes: 2, tasks: 3 },
    },
    "message.count": 4,
    "activity.count": 5,
    "aiDecision.count": 6,
    "enquiry.findFirst": {
      id: "lead-1",
      deletedAt: new Date("2026-11-01T00:00:00Z"),
      stage: "lost",
      source: "website",
      campaignLabel: null,
      guest: { id: "guest-1", fullName: "Asha Sample", isBlocked: false },
      _count: { activities: 1, messages: 1, calls: 1, notes: 1, tasks: 1, documents: 1 },
    },
    "enquiry.count": 1,
    "call.count": 0,
    "document.findMany": [{ storageKey: "files/a.pdf" }],
  };
  // Any model, any method: reads answer from the table above, writes are kept.
  const prisma: any = new Proxy(
    { $transaction: async (ops: Promise<unknown>[]) => Promise.all(ops) } as Record<string, unknown>,
    {
      get: (own, model: string) =>
        own[model] ??
        new Proxy({}, {
          get: (_, op: string) => async (args: any) => {
            if (/^(create|update|upsert|delete)/.test(op)) writes.push({ model, op, args });
            return reads[`${model}.${op}`];
          },
        }),
    },
  );
  return { writes, prisma };
});

vi.mock("@/lib/prisma", () => ({ prisma: db.prisma }));
vi.mock("@/lib/auth", () => ({ auth: vi.fn(async () => ({ user: { sub: "admin-1", name: "Admin" }, roles: ["ADMIN"] })) }));
vi.mock("@/lib/session-revocation", () => ({ isSessionRevoked: vi.fn(async () => null) }));
vi.mock("@/lib/logger", () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));
vi.mock("@/lib/storage", () => ({ deleteObject: vi.fn(async () => {}) }));
vi.mock("@/lib/guest-visits", () => ({ affectsVisited: vi.fn(), refreshGuestVisited: vi.fn(async () => {}) }));
vi.mock("@/lib/whatsapp-number-tag", () => ({ recomputeWhatsAppLineTags: vi.fn(async () => {}) }));

const deletes = () => db.writes.filter((w) => w.op === "deleteMany");
const whereOf = (model: string) => deletes().find((w) => w.model === model)!.args.where;
const activityCreated = () => db.writes.filter((w) => w.model === "activity" && w.op === "create").map((w) => w.args.data);

beforeEach(() => {
  db.writes.length = 0;
});

describe("the lead drawer's hard delete", () => {
  const hardDelete = () =>
    DELETE(new NextRequest("http://test.local/api/enquiries/lead-1?mode=hard", { method: "DELETE" }), {
      params: { id: "lead-1" },
    });

  it("destroys exactly the kinds of record its confirmation lists", async () => {
    expect((await hardDelete()).status).toBe(200);
    expect(deletes().map((w) => w.model).sort()).toEqual(Object.keys(LEAD_HARD_DELETE_DESTROYS).sort());
  });

  it("destroys them for the whole guest, as the confirmation warns, but keeps clinical files", async () => {
    await hardDelete();
    for (const model of Object.keys(LEAD_HARD_DELETE_DESTROYS)) {
      expect(whereOf(model).guestId, model).toBe("guest-1");
      expect(whereOf(model).enquiryId, model).toBeUndefined();
    }
    expect(whereOf("document").clinicalFormId).toBeNull();
  });

  it("removes only the one ticket and keeps the guest", async () => {
    await hardDelete();
    expect(db.writes.filter((w) => w.model === "enquiry")).toEqual([
      { model: "enquiry", op: "delete", args: { where: { id: "lead-1" } } },
    ]);
    expect(db.writes.filter((w) => w.model === "guest").map((w) => w.op)).toEqual(["update"]);
  });

  it("records who deleted the lead and how much went", async () => {
    await hardDelete();
    const [record, ...rest] = activityCreated();
    expect(rest).toEqual([]);
    expect(record).toMatchObject({
      guestId: "guest-1",
      actorSub: "admin-1",
      actorName: "Admin",
      actorRole: "ADMIN",
      actionType: "lead_hard_deleted",
      metadata: {
        deletedEnquiryId: "lead-1",
        stage: "qualified",
        destroyed: { messages: 4, documents: 1, activities: 5, aiDecisions: 6, notes: 2, tasks: 3 },
      },
    });
    expect(record.enquiryId).toBeUndefined();
    expect(LEAD_DELETION_RECORDS).toContain(record.actionType);
  });

  it("keeps earlier deletion records when it wipes the activity history", async () => {
    await hardDelete();
    expect(whereOf("activity").actionType).toEqual({ notIn: LEAD_DELETION_RECORDS });
  });
});

describe("a purge from Deleted Leads", () => {
  it("touches only this lead's records, as its confirmation says", async () => {
    await hardDeleteLead("lead-1", { sub: "admin-1" });
    expect(deletes().length).toBeGreaterThan(0);
    for (const { model, args } of deletes()) {
      expect(args.where.enquiryId, model).toBe("lead-1");
      expect(args.where.guestId, model).toBeUndefined();
    }
  });

  it("leaves a record the drawer's hard delete will not wipe", async () => {
    await hardDeleteLead("lead-1", { sub: "admin-1" });
    const [record] = activityCreated();
    expect(record.enquiryId).toBeUndefined();
    expect(LEAD_DELETION_RECORDS).toContain(record.actionType);
  });
});
