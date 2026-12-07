import { describe, it, expect } from "vitest";
import { formatUhid, isFutureArrival, UHID_PATTERN } from "./uhid";

describe("formatUhid", () => {
  it("is property, arrival month and a six-digit number", () => {
    expect(formatUhid(new Date("2026-12-01T10:00:00+05:30"), 1)).toBe("TREH-202612000001");
    expect(formatUhid(new Date("2027-01-03T10:00:00+05:30"), 3)).toBe("TREH-202701000003");
    expect(formatUhid(new Date("2026-12-15T10:00:00+05:30"), 999_999)).toMatch(UHID_PATTERN);
  });

  // 00:30 on the 1st in India is still the previous month in UTC.
  it("takes the month in India time", () => {
    expect(formatUhid(new Date("2026-11-30T19:00:00Z"), 7)).toBe("TREH-202612000007");
    expect(formatUhid(new Date("2026-11-30T18:00:00Z"), 7)).toBe("TREH-202611000007");
  });

  it("refuses a number that does not fit six digits", () => {
    for (const bad of [0, -1, 1.5, 1_000_000]) expect(() => formatUhid(new Date(), bad)).toThrow();
  });
});

describe("isFutureArrival", () => {
  const now = new Date("2026-12-01T09:00:00+05:30");
  it("allows today and earlier, in India time, but not tomorrow", () => {
    expect(isFutureArrival(new Date("2026-12-01T23:59:00+05:30"), now)).toBe(false);
    expect(isFutureArrival(new Date("2026-08-04T00:00:00+05:30"), now)).toBe(false);
    expect(isFutureArrival(new Date("2026-12-02T00:00:00+05:30"), now)).toBe(true);
  });
});
