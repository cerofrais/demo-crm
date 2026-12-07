import { afterEach, describe, expect, it, vi } from "vitest";

/**
 * The switch-it-off-and-redeploy contract, exercised by actually feeding the
 * modules a features file with the flag off. features.json is inlined at
 * build time, so each case swaps the file out and re-imports a fresh copy.
 */
async function withFlags(features: Record<string, unknown>) {
  vi.resetModules();
  vi.doMock("../../config/features.json", () => ({ default: { features } }));
  const f = await import("./features");
  const rbac = await import("./rbac");
  return { f, rbac };
}

afterEach(() => {
  vi.doUnmock("../../config/features.json");
  vi.resetModules();
});

const ALL_ON = Object.fromEntries(
  [
    "dashboard", "leads", "guests", "tasks", "health", "packages", "referrals", "resources", "reports", "calls",
    "activity", "deletedLeads", "aiAudit", "askDatabase", "users", "permissions", "whatsappNumbers", "autoReply",
    "broadcastStatus", "leadAssignment", "sheetCheck", "messageTemplates", "settings", "attendance",
  ].map((k) => [k, true]),
);

describe("switching the attendance feature off", () => {
  it("removes its nav entry for every role, Admin included", async () => {
    const { rbac } = await withFlags({ ...ALL_ON, attendance: false });
    for (const role of ["ADMIN", "MANAGER"] as const) {
      expect(rbac.navFor([role]).some((i) => i.href === "/attendance"), role).toBe(false);
    }
  });

  it("leaves every other feature exactly as it was", async () => {
    const on = await withFlags(ALL_ON);
    const before = on.rbac.navFor(["ADMIN"]).map((i) => i.href).filter((h) => h !== "/attendance");
    const off = await withFlags({ ...ALL_ON, attendance: false });
    expect(off.rbac.navFor(["ADMIN"]).map((i) => i.href)).toEqual(before);
  });

  it("reports it as disabled", async () => {
    const { f } = await withFlags({ ...ALL_ON, attendance: false });
    expect(f.isFeatureEnabled("attendance")).toBe(false);
    expect(f.disabledFeatures()).toEqual(["attendance"]);
  });

  it("brings it straight back when the flag is turned on again", async () => {
    const { rbac } = await withFlags(ALL_ON);
    expect(rbac.navFor(["ADMIN"]).some((i) => i.href === "/attendance")).toBe(true);
  });
});

describe("the flags file is strict", () => {
  it("treats a flag missing from the file as off", async () => {
    // A typo or a forgotten entry hides a feature; it must never enable one.
    const { f } = await withFlags({ dashboard: true });
    expect(f.isFeatureEnabled("attendance")).toBe(false);
    expect(f.isFeatureEnabled("dashboard")).toBe(true);
  });

  it("treats anything other than a literal true as off", async () => {
    const { f } = await withFlags({ attendance: "true", leads: 1, guests: null, tasks: "yes" });
    for (const name of ["attendance", "leads", "guests", "tasks"] as const) {
      expect(f.isFeatureEnabled(name), name).toBe(false);
    }
  });
});

describe("with the attendance feature switched on", () => {
  it("shows Attendance in the nav to a role that may see everyone's numbers, and hides it from one that may not", async () => {
    const { rbac } = await withFlags(ALL_ON);
    expect(rbac.navFor(["ADMIN"]).some((i) => i.href === "/attendance")).toBe(true);
    expect(rbac.navFor(["MANAGER"]).some((i) => i.href === "/attendance")).toBe(true);
    expect(rbac.navFor(["SALES"]).some((i) => i.href === "/attendance")).toBe(false);
  });
});
