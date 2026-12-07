import { describe, it, expect, vi, beforeEach } from "vitest";
import { buildCallStats, getCallStats, parseGranularity, type CallStatRow } from "./call-stats";
import { prisma } from "./prisma";

vi.mock("./prisma", () => ({
  prisma: { call: { aggregate: vi.fn(), count: vi.fn(), findMany: vi.fn() } },
}));

const IST = "+05:30";
const call = (when: string, rep: string | null, name: string | null = rep ? `Rep ${rep}` : null): CallStatRow => ({
  startedAt: new Date(`${when}${IST}`),
  repKeycloakId: rep,
  repName: name,
});
const none = { fromDay: null, toDay: null };

describe("buildCallStats — columns", () => {
  it("counts by Indian day: 1 a.m. IST belongs to that day, not the day before in UTC", () => {
    const s = buildCallStats([call("2026-12-02T01:00:00", "a"), call("2026-12-01T23:30:00", "a")], none, "day", "2026-12-02");
    expect(s.buckets.map((b) => [b.key, b.total])).toEqual([
      ["2026-12-01", 1],
      ["2026-12-02", 1],
    ]);
  });

  it("fills the quiet days between calls with empty columns", () => {
    const s = buildCallStats([call("2026-12-01T10:00:00", "a"), call("2026-12-04T10:00:00", "a")], none, "day", "2026-12-04");
    expect(s.buckets.map((b) => b.total)).toEqual([1, 0, 0, 1]);
  });

  it("runs an open end to today, so 'since 1 Dec' does not stop at the last call", () => {
    const s = buildCallStats([call("2026-12-01T10:00:00", "a")], { fromDay: "2026-12-01", toDay: null }, "day", "2026-12-03");
    expect(s.buckets.map((b) => b.key)).toEqual(["2026-12-01", "2026-12-02", "2026-12-03"]);
  });

  it("follows the filter's own dates even when no call falls on them", () => {
    const s = buildCallStats([], { fromDay: "2026-12-01", toDay: "2026-12-03" }, "day", "2026-12-10");
    expect(s.buckets.map((b) => b.total)).toEqual([0, 0, 0]);
  });

  it("starts weeks on Monday", () => {
    // 2026-12-06 is a Sunday, 2026-12-07 a Monday.
    const s = buildCallStats([call("2026-12-06T10:00:00", "a"), call("2026-12-07T10:00:00", "a")], none, "week", "2026-12-07");
    expect(s.buckets.map((b) => [b.key, b.total])).toEqual([
      ["2026-11-30", 1],
      ["2026-12-07", 1],
    ]);
  });

  it("groups by calendar month", () => {
    const s = buildCallStats([call("2026-11-30T23:00:00", "a"), call("2026-12-01T00:30:00", "a"), call("2026-12-20T10:00:00", "a")], none, "month", "2026-12-20");
    expect(s.buckets.map((b) => [b.key, b.total, b.label])).toEqual([
      ["2026-11-01", 1, "Nov"],
      ["2026-12-01", 2, "Dec"],
    ]);
  });

  it("puts the year on the labels only when the range crosses a year", () => {
    const within = buildCallStats([call("2026-12-01T10:00:00", "a")], none, "day", "2026-12-01");
    const across = buildCallStats([call("2025-12-31T10:00:00", "a"), call("2026-01-02T10:00:00", "a")], none, "day", "2026-01-02");
    expect(within.buckets[0].label).toBe("1 Dec");
    expect(across.buckets[0].label).toBe("31 Dec 25");
  });

  it("chooses the column width from the span when asked for auto", () => {
    const at = (from: string, to: string) => buildCallStats([], { fromDay: from, toDay: to }, "auto", to).granularity;
    expect(at("2026-12-01", "2026-12-07")).toBe("day");
    expect(at("2026-10-01", "2026-12-07")).toBe("week");
    expect(at("2026-01-01", "2026-12-07")).toBe("month");
  });

  it("steps up to weeks when days would be too many to draw", () => {
    const s = buildCallStats([], { fromDay: "2024-01-01", toDay: "2026-12-07" }, "day", "2026-12-07");
    expect(s.granularity).toBe("week");
    expect(s.buckets.length).toBeLessThanOrEqual(400);
  });

  it("describes the period in the tooltip title", () => {
    const [day] = buildCallStats([call("2026-12-07T10:00:00", "a")], none, "day", "2026-12-07").buckets;
    const [week] = buildCallStats([call("2026-12-07T10:00:00", "a")], none, "week", "2026-12-07").buckets;
    const [month] = buildCallStats([call("2026-12-07T10:00:00", "a")], none, "month", "2026-12-07").buckets;
    expect(day.title).toBe("Mon 7 Dec 2026");
    expect(week.title).toBe("Week of 7 Dec 2026 to 13 Dec 2026");
    expect(month.title).toBe("December 2026");
  });
});

describe("buildCallStats — reps", () => {
  it("lists reps busiest first, and each column's counts line up with them", () => {
    const rows = [
      call("2026-12-01T10:00:00", "a"),
      call("2026-12-01T11:00:00", "b"),
      call("2026-12-01T12:00:00", "b"),
      call("2026-12-02T09:00:00", "b"),
    ];
    const s = buildCallStats(rows, none, "day", "2026-12-02");
    expect(s.reps.map((r) => [r.key, r.total])).toEqual([["b", 3], ["a", 1]]);
    expect(s.buckets.map((b) => b.counts)).toEqual([
      [2, 1],
      [1, 0],
    ]);
  });

  it("orders reps with the same number of calls by name", () => {
    const s = buildCallStats([call("2026-12-01T10:00:00", "z", "Zed"), call("2026-12-01T11:00:00", "a", "Amy")], none, "day", "2026-12-01");
    expect(s.reps.map((r) => r.label)).toEqual(["Amy", "Zed"]);
  });

  it("keeps calls nobody took as their own series, last", () => {
    const s = buildCallStats([call("2026-12-01T10:00:00", "a"), call("2026-12-01T11:00:00", null)], none, "day", "2026-12-01");
    expect(s.reps.map((r) => [r.label, r.kind, r.total])).toEqual([
      ["Rep a", "value", 1],
      ["No rep", "unknown", 1],
    ]);
  });

  it("uses the newest name when a rep has been renamed, as one series", () => {
    const s = buildCallStats([call("2026-12-01T10:00:00", "a", "Old Name"), call("2026-12-03T10:00:00", "a", "New Name")], none, "day", "2026-12-03");
    expect(s.reps).toHaveLength(1);
    expect(s.reps[0]).toMatchObject({ label: "New Name", total: 2 });
  });

  it("shows seven reps by name and folds the rest into one", () => {
    const rows = Array.from({ length: 10 }, (_, i) => call("2026-12-01T10:00:00", `r${i}`)).concat(call("2026-12-01T11:00:00", "r0"));
    const s = buildCallStats(rows, none, "day", "2026-12-01");
    expect(s.reps).toHaveLength(8);
    expect(s.reps[0]).toMatchObject({ key: "r0", total: 2 });
    expect(s.reps[7]).toMatchObject({ kind: "other", total: 3, label: "Other reps (3)" });
    expect(s.buckets[0].counts.reduce((a, b) => a + b, 0)).toBe(11);
  });

  it("adds up: the columns' totals equal the number of calls", () => {
    const rows = [call("2026-12-01T10:00:00", "a"), call("2026-12-05T10:00:00", "b"), call("2026-12-09T10:00:00", null)];
    for (const g of ["day", "week", "month"] as const) {
      const s = buildCallStats(rows, none, g, "2026-12-09");
      expect(s.buckets.reduce((n, b) => n + b.total, 0)).toBe(3);
      expect(s.reps.reduce((n, r) => n + r.total, 0)).toBe(3);
    }
  });
});

describe("getCallStats", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(prisma.call.aggregate).mockResolvedValue({ _count: { _all: 2 }, _sum: { durationSec: 90 } } as never);
    vi.mocked(prisma.call.count).mockResolvedValue(1 as never);
    vi.mocked(prisma.call.findMany).mockResolvedValue([call("2026-12-01T10:00:00", "a"), call("2026-12-01T11:00:00", "a")] as never);
  });

  it("reports the totals for the whole selection", async () => {
    const s = await getCallStats({}, "day", new Date("2026-12-01T12:00:00Z"));
    expect(s).toMatchObject({ total: 2, totalDurationSec: 90, withRecording: 1, granularity: "day" });
  });

  it("selects with the same filter as the list, and ignores a page cursor", async () => {
    await getCallStats({ direction: "outbound", status: "completed", cursor: "2026-12-01T00:00:00.000Z" }, "auto", new Date("2026-12-01T12:00:00Z"));
    const where = vi.mocked(prisma.call.findMany).mock.calls[0][0]!.where;
    expect(where).toEqual({ direction: "outbound", status: "completed" });
  });
});

describe("parseGranularity", () => {
  it("accepts the four choices and falls back to auto", () => {
    expect(parseGranularity("week")).toBe("week");
    expect(parseGranularity("auto")).toBe("auto");
    expect(parseGranularity("year")).toBe("auto");
    expect(parseGranularity(null)).toBe("auto");
  });
});
