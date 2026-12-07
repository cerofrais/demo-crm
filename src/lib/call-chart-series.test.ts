import { describe, expect, it } from "vitest";
import type { CallStats } from "./call-stats";
import { chartLines, TOTAL_KEY } from "./call-chart-series";

const stats: CallStats = {
  total: 12,
  totalDurationSec: 0,
  withRecording: 0,
  requested: "auto",
  granularity: "day",
  reps: [
    { key: "a", label: "Asha", kind: "value", total: 7 },
    { key: "b", label: "Bala", kind: "value", total: 4 },
    { key: "__none", label: "No rep", kind: "unknown", total: 1 },
  ],
  buckets: [
    { key: "2026-12-01", label: "1 Dec", title: "Tue 1 Dec 2026", total: 5, counts: [3, 2, 0] },
    { key: "2026-12-02", label: "2 Dec", title: "Wed 2 Dec 2026", total: 0, counts: [0, 0, 0] },
    { key: "2026-12-03", label: "3 Dec", title: "Thu 3 Dec 2026", total: 7, counts: [4, 2, 1] },
  ],
};

describe("chartLines", () => {
  it("draws one line per rep, busiest first, with a count for every column", () => {
    const { lines, max } = chartLines(stats, new Set(), false);
    expect(lines.map((l) => [l.key, l.counts])).toEqual([
      ["a", [3, 0, 4]],
      ["b", [2, 0, 2]],
      ["__none", [0, 0, 1]],
    ]);
    expect(max).toBe(4);
  });

  it("leaves out the reps that are switched off", () => {
    const { lines } = chartLines(stats, new Set(["a", "__none"]), false);
    expect(lines.map((l) => l.key)).toEqual(["b"]);
  });

  it("adds a total of the reps that are shown, and the axis follows it", () => {
    const { lines, max } = chartLines(stats, new Set(), true);
    expect(lines[lines.length - 1]).toMatchObject({ key: TOTAL_KEY, kind: "total", counts: [5, 0, 7] });
    expect(max).toBe(7);
  });

  it("moves the total with the selection", () => {
    const { lines, max } = chartLines(stats, new Set(["a"]), true);
    expect(lines.map((l) => l.key)).toEqual(["b", "__none", TOTAL_KEY]);
    expect(lines[2].counts).toEqual([2, 0, 3]);
    expect(max).toBe(3);
  });

  it("draws nothing, and a flat axis, when every rep is off", () => {
    expect(chartLines(stats, new Set(["a", "b", "__none"]), false)).toEqual({ lines: [], max: 0 });
    const withTotal = chartLines(stats, new Set(["a", "b", "__none"]), true);
    expect(withTotal.lines[0].counts).toEqual([0, 0, 0]);
    expect(withTotal.max).toBe(0);
  });

  it("ignores a hidden key that is no longer a rep", () => {
    expect(chartLines(stats, new Set(["gone"]), false).lines).toHaveLength(3);
  });
});
