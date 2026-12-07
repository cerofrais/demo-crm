/**
 * The API routes enforce who may look and who may change, whatever the page
 * shows. The session and the database are stubbed; the routes are real.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const session = vi.hoisted(() => ({ roles: [] as string[], signedIn: true }));
const db = vi.hoisted(() => ({
  findMany: vi.fn(async () => []),
  aggregate: vi.fn(async () => ({ _count: 0, _max: { sortOrder: null } })),
  create: vi.fn(),
  updateMany: vi.fn(),
  findUnique: vi.fn(),
  deleteMany: vi.fn(async () => ({ count: 1 })),
}));
const run = vi.hoisted(() => ({ runWidget: vi.fn(async () => ({ ok: true })) }));

vi.mock("@/lib/auth", () => ({
  auth: async () => (session.signedIn ? { user: { sub: "u1", name: "Tester" }, roles: session.roles } : null),
}));
vi.mock("@/lib/session-revocation", () => ({ isSessionRevoked: async () => null }));
vi.mock("@/lib/prisma", () => ({ prisma: { analyticsDashboard: db } }));
vi.mock("./run", () => run);

import { GET as list, POST as create } from "@/app/api/analytics/dashboards/route";
import { DELETE as remove, PATCH as update } from "@/app/api/analytics/dashboards/[id]/route";
import { POST as query } from "@/app/api/analytics/query/route";
import { blankWidget } from "./templates";

const request = (method: string, body?: unknown) =>
  new NextRequest("http://localhost/api/analytics", {
    method,
    ...(body !== undefined && { body: typeof body === "string" ? body : JSON.stringify(body) }),
  });
const params = { params: { id: "d1" } };
const stored = {
  id: "d1", name: "n", description: null, widgets: [], sortOrder: 0,
  createdBySub: "u1", createdByName: "Tester", updatedByName: "Asha",
  createdAt: new Date("2026-12-01T00:00:00Z"), updatedAt: new Date("2026-12-01T00:00:00Z"),
};
const save = { name: "n2", expectedUpdatedAt: "2026-12-01T00:00:00.000Z" };
const question = { widget: { ...blankWidget("w"), title: "t" } };

const writes = () => [
  create(request("POST", { name: "x" })),
  update(request("PATCH", save), params),
  remove(request("DELETE"), params),
];

beforeEach(() => {
  vi.clearAllMocks();
  session.signedIn = true;
  db.create.mockResolvedValue(stored);
  db.updateMany.mockResolvedValue({ count: 1 });
  db.findUnique.mockResolvedValue(stored);
});

describe("analytics API permissions", () => {
  it("lets a read-only Viewer look and ask, but change nothing", async () => {
    session.roles = ["VIEWER"];
    const listed = await list();
    expect(listed.status).toBe(200);
    expect((await listed.json()).meta).toEqual({ canEdit: false });
    expect((await query(request("POST", question))).status).toBe(200);
    for (const res of await Promise.all(writes())) expect(res.status).toBe(403);
    expect(db.create).not.toHaveBeenCalled();
    expect(db.updateMany).not.toHaveBeenCalled();
    expect(db.deleteMany).not.toHaveBeenCalled();
  });

  it("lets a Manager do both", async () => {
    session.roles = ["MANAGER"];
    expect((await Promise.all(writes())).map((r) => r.status)).toEqual([201, 200, 200]);
  });

  it("refuses everyone without analytics.view", async () => {
    for (const role of ["SALES", "RECEPTION", "DOCTOR", "STAFF"]) {
      session.roles = [role];
      for (const res of await Promise.all([list(), query(request("POST", question)), ...writes()])) {
        expect(res.status, role).toBe(403);
      }
    }
    expect(run.runWidget).not.toHaveBeenCalled();
    session.signedIn = false;
    expect((await list()).status).toBe(401);
  });

  it("rejects anything the schema doesn't describe, before touching the database", async () => {
    session.roles = ["ADMIN"];
    for (const body of ["not json", { widget: { ...question.widget, groupBy: "phone" } }, { ...question, sql: "select 1" }, { sql: "select 1" }]) {
      expect((await query(request("POST", body))).status).toBe(400);
    }
    expect(run.runWidget).not.toHaveBeenCalled();
    expect((await create(request("POST", { name: "x", widgets: [] }))).status).toBe(400);
  });

  it("refuses to save over somebody else's newer change", async () => {
    session.roles = ["ADMIN"];
    db.updateMany.mockResolvedValue({ count: 0 });
    const res = await update(request("PATCH", save), params);
    expect(res.status).toBe(409);
    expect((await res.json()).error.message).toContain("Asha changed this dashboard");
    db.findUnique.mockResolvedValue(null);
    expect((await update(request("PATCH", save), params)).status).toBe(404);
  });
});
