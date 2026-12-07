import { describe, expect, it } from "vitest";
import { ageFromDob } from "@/lib/age";
import { ageBandKey, ageBands, ageStatus, AGE_BAND_PRESETS, parseBreakpoints } from "./age-bands";
import { fillTimeBuckets, resolveDateRange, resolveVisitRange, timeBucketLabel, weekStartOf, monthStart } from "./date-range";
import { nationalityKey, normalizeValue } from "./normalize";
import { ageBreakpointsSchema, NIGHT_BANDS, UNKNOWN, VISIT_AGE_MIN, type DateFilter } from "./schema";

const NOW = new Date("2026-12-01T06:00:00.000Z");

describe("age bands", () => {
  it("covers every plausible age exactly once", () => {
    for (const { breakpoints } of AGE_BAND_PRESETS) {
      expect(ageBreakpointsSchema.safeParse(breakpoints).success).toBe(true);
      const bands = ageBands(breakpoints);
      for (let age = 10; age <= 100; age++) {
        const hits = bands.filter((b) => age >= b.min && age <= b.max);
        expect(hits).toHaveLength(1);
        expect(ageBandKey(age, breakpoints)).toBe(hits[0].key);
      }
    }
  });

  it("labels them", () => {
    expect(ageBands([25, 35, 45]).map((b) => b.label)).toEqual(["Under 25", "25–34", "35–44", "45+"]);
    expect(ageBands([30, 31]).map((b) => b.label)).toEqual(["Under 30", "30", "31+"]);
  });

  it("puts a boundary age in the band that starts there", () => {
    expect(ageBandKey(34, [25, 35])).toBe("age1");
    expect(ageBandKey(35, [25, 35])).toBe("age2");
    expect(ageBandKey(null, [25])).toBe(UNKNOWN);
  });

  it("treats impossible dates of birth as unknown, and says which kind", () => {
    const dob = (s: string) => ageStatus(new Date(s), NOW);
    expect(ageStatus(null, NOW)).toEqual({ status: "missing", age: null });
    expect(dob("2026-11-30")).toEqual({ status: "implausible", age: null }); // typed today
    expect(dob("2030-01-01").status).toBe("implausible"); // in the future
    expect(dob("0090-05-05").status).toBe("implausible"); // two-digit year
    expect(dob("1890-01-01").status).toBe("implausible");
    expect(dob("2018-01-01").status).toBe("implausible"); // eight
    expect(dob("2014-01-01")).toEqual({ status: "known", age: 12 });
    expect(dob("1986-06-15")).toEqual({ status: "known", age: 40 });
  });

  it("falls back to the age a pre-arrival form stated, moved on by the years since", () => {
    const said = (formAge: number, on: string) => ({ formAge, formAgeOn: new Date(on) });
    expect(ageStatus(null, NOW, said(40, "2026-11-01"))).toEqual({ status: "known", age: 40 });
    expect(ageStatus(null, NOW, said(40, "2024-11-01"))).toEqual({ status: "known", age: 42 });
    // A believable date of birth wins; an unbelievable one does not hide the form.
    expect(ageStatus(new Date("1986-06-15"), NOW, said(55, "2026-11-01")).age).toBe(40);
    expect(ageStatus(new Date("2026-11-01"), NOW, said(33, "2026-11-01"))).toEqual({ status: "known", age: 33 });
    expect(ageStatus(null, NOW, said(7, "2026-11-01"))).toEqual({ status: "implausible", age: null });
    // An age with no date to count from says nothing.
    expect(ageStatus(null, NOW, { formAge: 40, formAgeOn: null })).toEqual({ status: "missing", age: null });
  });

  it("works age out the way the rest of the CRM does", () => {
    for (const years of [18, 25, 41, 67]) {
      const dob = new Date(Date.now() - (years * 365.25 + 3) * 86_400_000);
      expect(ageStatus(dob, new Date()).age).toBe(ageFromDob(dob));
    }
  });

  it("reads typed split ages", () => {
    expect(parseBreakpoints("25, 35 45;55")).toEqual([25, 35, 45, 55]);
    expect(parseBreakpoints("25, thirty")).toBeNull();
  });
});

describe("date ranges in IST", () => {
  const range = (preset: Parameters<typeof resolveDateRange>[0]["preset"], now = NOW) => resolveDateRange({ preset }, now);

  it("starts and ends a day at 18:30 UTC", () => {
    const r = resolveDateRange({ preset: "custom", from: "2026-08-01", to: "2026-08-01" }, NOW);
    expect(r.from?.toISOString()).toBe("2026-07-31T18:30:00.000Z");
    expect(r.to?.toISOString()).toBe("2026-08-01T18:30:00.000Z");
    expect(r.label).toBe("1 Aug 2026");
  });

  it("is already tomorrow in India late in the UTC evening", () => {
    // 30 Nov 19:00 UTC is 1 Dec 00:30 IST.
    const late = new Date("2026-11-30T19:00:00.000Z");
    expect(range("today", late).fromDay).toBe("2026-12-01");
    expect(range("this_month", late).fromDay).toBe("2026-12-01");
    expect(range("last_month", late)).toMatchObject({ fromDay: "2026-11-01", toDay: "2026-11-30" });
  });

  it("counts whole days, ending today", () => {
    expect(range("last_7_days")).toMatchObject({ fromDay: "2026-11-25", toDay: "2026-12-01" });
    expect(range("last_30_days").fromDay).toBe("2026-11-02");
    expect(range("last_90_days").fromDay).toBe("2026-09-03");
  });

  it("handles year edges", () => {
    const jan = new Date("2027-01-15T06:00:00.000Z");
    expect(range("last_month", jan)).toMatchObject({ fromDay: "2026-12-01", toDay: "2026-12-31" });
    expect(range("last_12_months", jan).fromDay).toBe("2026-02-01");
    expect(range("this_year", jan).fromDay).toBe("2027-01-01");
    // India's financial year turns on 1 April.
    expect(range("this_financial_year", jan).fromDay).toBe("2026-04-01");
    expect(range("this_financial_year", new Date("2027-04-01T06:00:00.000Z")).fromDay).toBe("2027-04-01");
    expect(range("this_financial_year", new Date("2027-03-31T06:00:00.000Z")).fromDay).toBe("2026-04-01");
  });

  it("has no limits for all time", () => {
    expect(range("all")).toMatchObject({ from: null, to: null, label: "All time" });
  });
});

describe("time buckets", () => {
  it("starts weeks on Monday and months on the first", () => {
    expect(weekStartOf("2026-11-30")).toBe("2026-11-30"); // a Monday
    expect(weekStartOf("2026-12-06")).toBe("2026-11-30"); // the Sunday after
    expect(weekStartOf("2027-01-01")).toBe("2026-12-28");
    expect(monthStart("2026-01-31", 1)).toBe("2026-02-01");
    expect(monthStart("2026-01-31", -1)).toBe("2025-12-01");
  });

  it("fills quiet periods with a bucket of their own", () => {
    expect(fillTimeBuckets("month", ["2026-09-01", "2026-11-01"], { fromDay: "2026-08-15", toDay: "2026-12-31" }, NOW)).toEqual([
      "2026-08-01", "2026-09-01", "2026-10-01", "2026-11-01", "2026-12-01",
    ]);
    // All time runs from the first data to now, not from the start of time.
    expect(fillTimeBuckets("month", ["2026-10-01"], { fromDay: null, toDay: null }, NOW)).toEqual([
      "2026-10-01", "2026-11-01", "2026-12-01",
    ]);
    expect(fillTimeBuckets("week", ["2026-11-16"], { fromDay: null, toDay: "2026-11-22" }, NOW)).toEqual(["2026-11-16"]);
    expect(fillTimeBuckets("month", [], { fromDay: "2026-01-01", toDay: null }, NOW)).toEqual([]);
  });

  it("gives up filling rather than draw thousands of columns", () => {
    expect(fillTimeBuckets("week", ["2001-01-01", "2026-11-30"], { fromDay: null, toDay: null }, NOW)).toHaveLength(2);
  });

  it("labels them", () => {
    expect(timeBucketLabel("month", "2026-08-01")).toBe("Aug 2026");
    expect(timeBucketLabel("week", "2026-11-30")).toBe("30 Nov 26");
  });
});

describe("free text", () => {
  it("merges spacing, case and trailing punctuation, not spellings", () => {
    expect(normalizeValue("  New   Delhi, ")).toBe("new delhi");
    expect(normalizeValue("NEW DELHI.")).toBe("new delhi");
    expect(normalizeValue("Hyd")).not.toBe(normalizeValue("Hyderabad"));
  });

  it("knows a placeholder is not a value", () => {
    for (const junk of ["", "   ", "NA", "n/a", "N.A.", "-", "None", "unknown", null, undefined]) {
      expect(normalizeValue(junk), String(junk)).toBeNull();
    }
  });
});

describe("visits", () => {
  const window = (preset: DateFilter["preset"], extra: Partial<DateFilter> = {}, includeUpcoming = false) =>
    resolveVisitRange({ filters: { date: { preset, ...extra } }, includeUpcoming }, NOW);

  it("leaves a window that ends today open, so upcoming arrivals can be counted out", () => {
    expect(window("last_30_days")).toMatchObject({ fromDay: "2026-11-02", toDay: null, today: "2026-12-01" });
    expect(window("last_12_months")).toMatchObject({ fromDay: "2026-01-01", toDay: null });
    expect(window("all")).toMatchObject({ fromDay: null, toDay: null });
  });

  it("keeps the end of a window in the past, or one typed by hand", () => {
    expect(window("last_month").toDay).toBe("2026-11-30");
    expect(window("custom", { from: "2026-11-01", to: "2026-12-01" }).toDay).toBe("2026-12-01");
    expect(window("custom", { from: "2026-12-01", to: "2027-01-31" }).toDay).toBe("2027-01-31");
    expect(window("all", {}, true).label).toBe("All time, upcoming included");
  });

  it("uses today in India", () => {
    const late = new Date("2026-11-30T19:00:00.000Z");
    expect(resolveVisitRange({ filters: { date: { preset: "all" } }, includeUpcoming: false }, late).today).toBe("2026-12-01");
  });

  it("starts age bands at one, so children aren't called impossible", () => {
    expect(ageBands([25, 35], VISIT_AGE_MIN)[0]).toMatchObject({ label: "Under 25", min: 1, max: 24 });
  });

  it("folds the obvious ways of writing a nationality, and no others", () => {
    for (const us of ["US", "usa", "U.S.A.", " United  States ", "American"]) {
      expect(nationalityKey(us), us).toBe("united states");
    }
    expect(nationalityKey("Indian")).toBe(nationalityKey("INDIA"));
    expect(nationalityKey("U.K")).toBe("united kingdom");
    expect(nationalityKey("NRI")).toBe("nri");
    expect(nationalityKey("Indian American")).toBe("indian american");
    expect(nationalityKey("NA")).toBeNull();
  });

  it("has no more length-of-stay bands than there are colours, in order", () => {
    expect(NIGHT_BANDS.length).toBeLessThanOrEqual(7);
    expect(NIGHT_BANDS.map((b) => b.min)).toEqual([0, 1, 2, 3, 4, 7, 14]);
  });
});
