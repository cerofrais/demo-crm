import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resolveReportRange } from "./report-range";

const resolve = (query: string) => resolveReportRange(new URLSearchParams(query));

/** What the routes do with the result: `createdAt: { gte: start, lte: end }`. */
const counts = (query: string, at: string) => {
  const { start, end } = resolve(query);
  const t = new Date(at).getTime();
  return t >= start.getTime() && t <= end.getTime();
};

describe("resolveReportRange — custom date-only range (IST days)", () => {
  const query = "startDate=2026-11-01&endDate=2026-11-30";

  it("runs from 00:00:00.000 IST of the first day to 23:59:59.999 IST of the last", () => {
    const { start, end, period } = resolve(query);
    expect(start.toISOString()).toBe("2026-10-31T18:30:00.000Z");
    expect(end.toISOString()).toBe("2026-11-30T18:29:59.999Z");
    expect(period).toBe("custom");
  });

  it("counts records from any time on the final day", () => {
    expect(counts(query, "2026-11-30T09:00:00+05:30")).toBe(true);
    expect(counts(query, "2026-11-30T23:59:59.999+05:30")).toBe(true);
    expect(counts(query, "2026-12-01T00:00:00.000+05:30")).toBe(false);
  });

  it("counts records from the first moment of the first day", () => {
    expect(counts(query, "2026-11-01T00:00:00.000+05:30")).toBe(true);
    expect(counts(query, "2026-10-31T23:59:59.999+05:30")).toBe(false);
  });

  it("covers the whole day when both dates are the same", () => {
    const sameDay = "startDate=2026-11-15&endDate=2026-11-15";
    const { start, end } = resolve(sameDay);
    expect(start.toISOString()).toBe("2026-11-14T18:30:00.000Z");
    expect(end.toISOString()).toBe("2026-11-15T18:29:59.999Z");
    expect(counts(sameDay, "2026-11-15T02:00:00+05:30")).toBe(true);
    expect(counts(sameDay, "2026-11-15T17:00:00+05:30")).toBe(true);
  });

  it("wins over a period given alongside it", () => {
    expect(resolve(`${query}&period=day`).period).toBe("custom");
  });
});

describe("resolveReportRange — full timestamps", () => {
  it("takes them as the exact instants given", () => {
    const { start, end, period } = resolve(
      new URLSearchParams({
        startDate: "2026-11-01T04:15:00.000Z",
        endDate: "2026-11-30T12:00:00+05:30",
      }).toString(),
    );
    expect(start.toISOString()).toBe("2026-11-01T04:15:00.000Z");
    expect(end.toISOString()).toBe("2026-11-30T06:30:00.000Z");
    expect(period).toBe("custom");
  });

  it("resolves each end on its own when the two forms are mixed", () => {
    const { start, end } = resolve("startDate=2026-11-01T04:15:00.000Z&endDate=2026-11-30");
    expect(start.toISOString()).toBe("2026-11-01T04:15:00.000Z");
    expect(end.toISOString()).toBe("2026-11-30T18:29:59.999Z");
  });
});

describe("resolveReportRange — presets and fallbacks", () => {
  const now = new Date("2026-11-15T12:00:00.000Z");

  beforeEach(() => {
    // The presets step back through the server's local calendar, so pin the
    // zone to get the same instants on every machine.
    vi.stubEnv("TZ", "UTC");
    vi.useFakeTimers();
    vi.setSystemTime(now);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
  });

  it.each([
    ["period=day", "day", "2026-11-14T12:00:00.000Z"],
    ["period=week", "week", "2026-11-08T12:00:00.000Z"],
    ["period=month", "month", "2026-10-15T12:00:00.000Z"],
    ["period=all", "all", "1976-11-15T12:00:00.000Z"],
    ["", "week", "2026-11-08T12:00:00.000Z"],
  ])("%j ends now", (query, period, expectedStart) => {
    const range = resolve(query);
    expect(range.period).toBe(period);
    expect(range.start.toISOString()).toBe(expectedStart);
    expect(range.end.toISOString()).toBe(now.toISOString());
  });

  it.each([
    "startDate=2026-11-01",
    "endDate=2026-11-30",
    "startDate=&endDate=2026-11-30",
    "startDate=nonsense&endDate=2026-11-30",
    "startDate=2026-11-01&endDate=2026-13-45",
  ])("ignores the incomplete or unreadable range %j", (query) => {
    const range = resolve(`${query}&period=day`);
    expect(range.period).toBe("day");
    expect(range.end.toISOString()).toBe(now.toISOString());
  });
});
