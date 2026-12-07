/** The Calls tab's From / To filter, from the query string to the database filter. */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";
import { GET } from "@/app/api/calls/route";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";

vi.mock("@/lib/auth", () => ({ auth: vi.fn() }));
vi.mock("@/lib/session-revocation", () => ({ isSessionRevoked: vi.fn(async () => null) }));
vi.mock("@/lib/prisma", () => ({ prisma: { call: { findMany: vi.fn(async () => []) } } }));
vi.mock("@/lib/logger", () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));

/** The `startedAt` condition the route ends up querying with. */
async function startedAtFor(query: string) {
  const res = await GET(new NextRequest(`http://test.local/api/calls?${query}`));
  expect(res.status).toBe(200);
  const args = vi.mocked(prisma.call.findMany).mock.calls[0][0];
  return args?.where?.startedAt;
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(auth).mockResolvedValue({ user: { sub: "user-1", name: "Test Admin" }, roles: ["ADMIN"] } as never);
});

describe("GET /api/calls — date filter", () => {
  it("covers whole IST days from the first date to the last", async () => {
    expect(await startedAtFor("from=2026-11-01&to=2026-11-30")).toEqual({
      gte: new Date("2026-11-01T00:00:00.000+05:30"),
      lte: new Date("2026-11-30T23:59:59.999+05:30"),
    });
  });

  it("covers the whole day when both dates are the same", async () => {
    expect(await startedAtFor("from=2026-11-15&to=2026-11-15")).toEqual({
      gte: new Date("2026-11-15T00:00:00.000+05:30"),
      lte: new Date("2026-11-15T23:59:59.999+05:30"),
    });
  });

  it("works with only a From date", async () => {
    expect(await startedAtFor("from=2026-11-15")).toEqual({
      gte: new Date("2026-11-15T00:00:00.000+05:30"),
    });
  });

  it("works with only a To date", async () => {
    expect(await startedAtFor("to=2026-11-15")).toEqual({
      lte: new Date("2026-11-15T23:59:59.999+05:30"),
    });
  });

  it("takes full timestamps as the exact instants given", async () => {
    const query = new URLSearchParams({ from: "2026-11-01T04:15:00.000Z", to: "2026-11-30T12:00:00+05:30" });
    expect(await startedAtFor(query.toString())).toEqual({
      gte: new Date("2026-11-01T04:15:00.000Z"),
      lte: new Date("2026-11-30T06:30:00.000Z"),
    });
  });

  it("does not filter by date when neither is given", async () => {
    expect(await startedAtFor("")).toBeUndefined();
  });
});

// "Load more" sends the same filters plus a cursor: the startedAt of the last
// call already shown.
describe("GET /api/calls — date filter on later pages", () => {
  const cursor = "2026-11-10T08:00:00.000Z";

  it("keeps both dates alongside the cursor", async () => {
    expect(await startedAtFor(`from=2026-11-01&to=2026-11-30&cursor=${cursor}`)).toEqual({
      gte: new Date("2026-11-01T00:00:00.000+05:30"),
      lte: new Date("2026-11-30T23:59:59.999+05:30"),
      lt: new Date(cursor),
    });
  });

  it("keeps a From date on its own", async () => {
    expect(await startedAtFor(`from=2026-11-01&cursor=${cursor}`)).toEqual({
      gte: new Date("2026-11-01T00:00:00.000+05:30"),
      lt: new Date(cursor),
    });
  });

  it("pages by the cursor alone when no date is picked", async () => {
    expect(await startedAtFor(`cursor=${cursor}`)).toEqual({ lt: new Date(cursor) });
  });
});
