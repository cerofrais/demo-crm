/** The Reports tab's source x stage matrix. */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";
import { GET } from "@/app/api/reports/source-stage-matrix/route";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";

vi.mock("@/lib/auth", () => ({ auth: vi.fn() }));
vi.mock("@/lib/session-revocation", () => ({ isSessionRevoked: vi.fn(async () => null) }));
vi.mock("@/lib/prisma", () => ({
  prisma: { enquiry: { groupBy: vi.fn(), findMany: vi.fn() }, leadMerge: { findMany: vi.fn(async () => []) } },
}));
vi.mock("@/lib/logger", () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));

type Row = { source: string; stage: string; count: number };

function database(live: Row[], deleted: Row[] = []) {
  vi.mocked(prisma.enquiry.groupBy).mockImplementation((async ({ where }: { where: { deletedAt: unknown } }) =>
    (where.deletedAt === null ? live : deleted).map((g) => ({
      source: g.source,
      stage: g.stage,
      _count: g.count,
    }))) as never);
}

async function matrix(query = "period=month") {
  const res = await GET(new NextRequest(`http://test.local/api/reports/source-stage-matrix?${query}`));
  expect(res.status).toBe(200);
  const rows = ((await res.json()) as { data: Row[] }).data;
  return Object.fromEntries(rows.map((r) => [`${r.source}/${r.stage}`, r.count]));
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(auth).mockResolvedValue({ user: { sub: "user-1", name: "Test Admin" }, roles: ["ADMIN"] } as never);
});

describe("source x stage matrix — what it counts", () => {
  it("counts deleted leads in Lost / Dead, leaving staff and non-leads where they were", async () => {
    database(
      [{ source: "email", stage: "lost", count: 1 }],
      [
        { source: "email", stage: "lost", count: 4 },
        { source: "email", stage: "new_lead", count: 2 },
        { source: "email", stage: "staff", count: 1 },
        { source: "email", stage: "non_leads", count: 3 },
      ],
    );
    expect(await matrix()).toEqual({ "email/lost": 7, "email/staff": 1, "email/non_leads": 3 });
  });

  it("does not count a lead merged into another card", async () => {
    vi.mocked(prisma.leadMerge.findMany).mockResolvedValueOnce([{ sourceEnquiryId: "m1" }] as never);
    database([]);
    await matrix();
    expect(prisma.leadMerge.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { undoneAt: null } }));
    const deleted = vi.mocked(prisma.enquiry.groupBy).mock.calls[1][0].where;
    expect(deleted).toMatchObject({ deletedAt: { not: null }, id: { notIn: ["m1"] } });
  });

  it("counts leads in range by source and stage", async () => {
    database([
      { source: "pre_arrival", stage: "converted", count: 2 },
      { source: "email", stage: "non_leads", count: 1 },
    ]);
    expect(await matrix("startDate=2026-11-01&endDate=2026-11-30&campaignLabel=detox")).toEqual({
      "pre_arrival/converted": 2,
      "email/non_leads": 1,
    });
    expect(vi.mocked(prisma.enquiry.groupBy).mock.calls[0][0].where).toMatchObject({ deletedAt: null });
  });

  it("narrows to pre-arrival leads", async () => {
    database([]);
    await matrix("source=pre_arrival");
    expect(vi.mocked(prisma.enquiry.groupBy).mock.calls[0][0].where).toMatchObject({ source: "pre_arrival" });
  });
});

describe("source x stage matrix — rows on screen", () => {
  it("lists every lead source once, with the form row after Email", async () => {
    const { matrixRowIds, matrixRowName } = await import("@/lib/source-matrix");
    const { SOURCE_IDS } = await import("@/lib/analytics/schema");
    const ids = matrixRowIds([]);
    expect(ids).toEqual([...SOURCE_IDS]);
    expect(ids[ids.indexOf("email") + 1]).toBe("pre_arrival");
    expect(matrixRowName("pre_arrival")).toBe("Pre-arrival");
    expect(ids.map(matrixRowName)).not.toContain("Google Sheets");
  });

  it("gives each website form with leads a row of its own, listed ones first", async () => {
    const { matrixRowIds, matrixRowName } = await import("@/lib/source-matrix");
    const rows = ["form:a-new-page", "form:weight-loss-management", "form:viewing-sample-itinerary", "website_form"].map(
      (source) => ({ source, stage: "new_lead", count: 1 }),
    );
    const ids = matrixRowIds(rows);
    expect(ids.slice(0, 4)).toEqual([
      "form:viewing-sample-itinerary",
      "form:weight-loss-management",
      "form:a-new-page",
      "website_form",
    ]);
    expect(ids.slice(0, 4).map(matrixRowName)).toEqual([
      "Viewing Sample Itinerary",
      "Weight Loss Management",
      "A New Page",
      "Website (other)",
    ]);
  });
});

describe("source x stage matrix — website forms", () => {
  it("counts website leads under the form they came from", async () => {
    vi.mocked(prisma.enquiry.groupBy).mockResolvedValueOnce([
      // The live query; the one for deleted leads finds none.
      { source: "website_form", websiteForm: "enquire-now", stage: "new_lead", _count: 2 },
      { source: "website_form", websiteForm: null, stage: "new_lead", _count: 1 },
    ] as never);
    vi.mocked(prisma.enquiry.groupBy).mockResolvedValueOnce([] as never);
    expect(await matrix()).toEqual({ "form:enquire-now/new_lead": 2, "website_form/new_lead": 1 });
  });

  it("narrows to one form", async () => {
    database([]);
    await matrix("source=form:enquire-now");
    expect(vi.mocked(prisma.enquiry.groupBy).mock.calls[0][0].where).toMatchObject({
      source: "website_form",
      websiteForm: "enquire-now",
    });
  });
});

describe("source x stage matrix — staff and non-leads", () => {
  it("draws them after the total and leaves them out of it", async () => {
    const { MATRIX_COLUMNS, matrixValue } = await import("@/lib/source-matrix");
    expect(MATRIX_COLUMNS.slice(-4).map((c) => c.label)).toEqual(["Lost / Dead", "Total", "Staff", "Non-Leads"]);
    const rows = [
      { source: "email", stage: "new_lead", count: 2 },
      { source: "email", stage: "lost", count: 3 },
      { source: "email", stage: "staff", count: 10 },
      { source: "phone", stage: "non_leads", count: 20 },
    ];
    expect(matrixValue(rows, "email", "total")).toBe(5);
    expect(matrixValue(rows, "phone", "total")).toBe(0);
    expect(matrixValue(rows, null, "total")).toBe(5);
    expect(matrixValue(rows, null, "staff")).toBe(10);
    expect(matrixValue(rows, null, "non_leads")).toBe(20);
  });
});

describe("source x stage matrix — tags", () => {
  const lead = (stage: string, tags: string[], guestTags: string[] = []) => ({
    source: "phone",
    websiteForm: null,
    stage,
    tags,
    isReturningFlag: false,
    campaignLabel: null,
    guest: { dateOfBirth: null, phone: "+919800000000", tags: guestTags },
  });

  async function tagged() {
    const res = await GET(new NextRequest("http://test.local/api/reports/source-stage-matrix?by=tags&period=month"));
    expect(res.status).toBe(200);
    return ((await res.json()) as { data: (Row & { tags: string[] })[] }).data;
  }

  it("gives each lead the tags on its card, deleted leads in Lost / Dead", async () => {
    vi.mocked(prisma.enquiry.findMany)
      .mockResolvedValueOnce([
        // Not yet synced: the source tag is worked out on read.
        lead("new_lead", ["vip"], ["wa:918712623060", "import-batch"]),
        lead("new_lead", ["vip"], ["wa:918712623060"]),
      ] as never)
      .mockResolvedValueOnce([lead("new_lead", [])] as never);
    expect(await tagged()).toEqual([
      { source: "phone", stage: "new_lead", count: 2, tags: ["source:phone", "vip", "wa:918712623060"] },
      { source: "phone", stage: "lost", count: 1, tags: ["source:phone"] },
    ]);
    expect(vi.mocked(prisma.enquiry.findMany).mock.calls[1][0]?.where).toMatchObject({ deletedAt: { not: null } });
  });

  it("leaves out every lead carrying a removed tag, keeping its row", async () => {
    const { withoutTags, tagLeadCounts, matrixValue, matrixTable } = await import("@/lib/source-matrix");
    const rows = [
      { source: "form:enquire-now", stage: "new_lead", count: 2, tags: ["vip", "foreign"] },
      { source: "phone", stage: "new_lead", count: 3, tags: ["vip"] },
      { source: "phone", stage: "converted", count: 4, tags: [] },
    ];
    expect(tagLeadCounts(rows)).toEqual(new Map([["vip", 5], ["foreign", 2]]));
    expect(matrixValue(withoutTags(rows, new Set()), null, "total")).toBe(9);
    const left = withoutTags(rows, new Set(["foreign"]));
    expect(matrixValue(left, null, "total")).toBe(7);
    expect(matrixValue(left, "form:enquire-now", "total")).toBe(0);
    expect(matrixTable(left).map((r) => r[0])).toContain("Enquire Now");
    expect(matrixValue(withoutTags(rows, new Set(["vip"])), null, "total")).toBe(4);
  });
});
