import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  attendanceEmployee: { findMany: vi.fn(), updateMany: vi.fn() },
  attendanceDepartment: { findMany: vi.fn() },
}));
vi.mock("../prisma", () => ({ prisma: db }));
vi.mock("../logger", () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));

import { LEAVER_GRACE_MS, LEAVER_MIN_ALLOWANCE, deactivateLeavers, pickLeavers } from "./leavers";
import { departmentsWithPeople } from "./service";

const NOW = new Date("2026-12-02T10:00:00Z");
const ago = (ms: number) => new Date(NOW.getTime() - ms);
const HOUR = 3_600_000;
const DAY = 24 * HOUR;

/** n people seen a moment ago, then the given codes unseen for `unseenFor`. */
function roster(seen: number, unseen: string[] = [], unseenFor = 30 * DAY) {
  return [
    ...Array.from({ length: seen }, (_, i) => ({ empCode: `S${i}`, syncedAt: ago(10 * 60_000) })),
    ...unseen.map((empCode) => ({ empCode, syncedAt: ago(unseenFor) })),
  ];
}

describe("pickLeavers", () => {
  it("picks people not seen for longer than the grace period", () => {
    expect(pickLeavers(roster(79, ["0034"]), NOW)).toEqual({ leavers: ["0034"], held: 0 });
  });

  it("leaves everyone alone when everybody was seen in the last sync", () => {
    expect(pickLeavers(roster(79), NOW)).toEqual({ leavers: [], held: 0 });
  });

  it("gives somebody a full day before treating a missed read as leaving", () => {
    const justInside = [{ empCode: "A", syncedAt: ago(LEAVER_GRACE_MS - 1000) }];
    const justOutside = [{ empCode: "B", syncedAt: ago(LEAVER_GRACE_MS + 1000) }];
    expect(pickLeavers([...roster(20), ...justInside], NOW).leavers).toEqual([]);
    expect(pickLeavers([...roster(20), ...justOutside], NOW).leavers).toEqual(["B"]);
  });

  it("refuses to act when too many are unseen at once, as a broken read would look", () => {
    // 79 active, 16 unseen: over 20%.
    const unseen = Array.from({ length: 16 }, (_, i) => `U${i}`);
    expect(pickLeavers(roster(63, unseen), NOW)).toEqual({ leavers: [], held: 16 });
  });

  it("acts on exactly the allowed number", () => {
    const fifteen = Array.from({ length: 15 }, (_, i) => `U${i}`);
    expect(pickLeavers(roster(64, fifteen), NOW).leavers).toHaveLength(15);
  });

  it("always allows a handful, even on a small roster", () => {
    const few = Array.from({ length: LEAVER_MIN_ALLOWANCE }, (_, i) => `U${i}`);
    expect(pickLeavers(roster(3, few), NOW).leavers).toHaveLength(LEAVER_MIN_ALLOWANCE);
    expect(pickLeavers(roster(3, [...few, "X"]), NOW)).toEqual({ leavers: [], held: LEAVER_MIN_ALLOWANCE + 1 });
  });

  it("does nothing for an empty roster", () => {
    expect(pickLeavers([], NOW)).toEqual({ leavers: [], held: 0 });
  });
});

describe("deactivateLeavers", () => {
  beforeEach(() => {
    db.attendanceEmployee.findMany.mockReset();
    db.attendanceEmployee.updateMany.mockReset();
    db.attendanceEmployee.updateMany.mockResolvedValue({ count: 1 });
  });

  it("marks the unseen person inactive, without deleting them or touching anyone else", async () => {
    db.attendanceEmployee.findMany.mockResolvedValue(roster(79, ["0034"]));
    expect(await deactivateLeavers(NOW)).toEqual({ deactivated: ["0034"], held: 0 });

    expect(db.attendanceEmployee.findMany.mock.calls[0]![0].where).toEqual({ active: true });
    const write = db.attendanceEmployee.updateMany.mock.calls[0]![0];
    expect(write.data).toEqual({ active: false });
    expect(write.where.empCode).toEqual({ in: ["0034"] });
    // Re-checked in the write itself.
    expect(write.where.active).toBe(true);
    expect(write.where.syncedAt.lt).toEqual(ago(LEAVER_GRACE_MS));
  });

  it("writes nothing when nobody is unseen, or when too many are", async () => {
    db.attendanceEmployee.findMany.mockResolvedValue(roster(79));
    expect((await deactivateLeavers(NOW)).deactivated).toEqual([]);

    db.attendanceEmployee.findMany.mockResolvedValue(roster(60, Array.from({ length: 19 }, (_, i) => `U${i}`)));
    expect((await deactivateLeavers(NOW)).held).toBe(19);
    expect(db.attendanceEmployee.updateMany).not.toHaveBeenCalled();
  });
});

describe("the department filter", () => {
  it("offers only departments somebody active is in, so a renamed one disappears", async () => {
    db.attendanceDepartment.findMany.mockResolvedValue([{ id: 14, name: "Medical" }]);
    expect(await departmentsWithPeople()).toEqual([{ id: 14, name: "Medical" }]);
    const args = db.attendanceDepartment.findMany.mock.calls[0]![0];
    expect(args.where).toEqual({ employees: { some: { active: true } } });
    expect(args.orderBy).toEqual({ name: "asc" });
  });
});
