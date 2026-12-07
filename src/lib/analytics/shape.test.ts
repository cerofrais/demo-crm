import { describe, expect, it } from "vitest";
import { axisTicks, labelStride, wrapLabel } from "@/components/analytics/axis";
import { csvFilename, resultCsv, resultTable, safeCsvText } from "./csv";
import type { CoverageRow, DataRow } from "./query";
import { OTHER, UNKNOWN, type Widget } from "./schema";
import { coverageLines, shapeResult } from "./shape";
import { blankWidget } from "./templates";

const NOW = new Date("2026-12-01T06:00:00.000Z");
const widget = (over: Partial<Widget> = {}): Widget => ({
  ...blankWidget("w"),
  title: "t",
  ageBands: [25, 35],
  ...over,
});

function row(gk: string | null, sk: string | null, leads: number, extra: Partial<DataRow> = {}): DataRow {
  return {
    gk, sk,
    g_all: gk === null ? 1 : 0,
    s_all: sk === null ? 1 : 0,
    records: leads, people: leads, won: 0, repeaters: 0, nights: 0, stays: 0,
    g_members: 1, s_members: 1, g_label: null, s_label: null,
    ...extra,
  };
}

/** The rows an unsplit grouping returns. */
function grouped(counts: [string, number, Partial<DataRow>?][]): DataRow[] {
  const total = counts.reduce((a, [, n]) => a + n, 0);
  return [
    row(null, null, total),
    row(null, "", total),
    ...counts.flatMap(([k, n, extra]) => [row(k, null, n, extra), row(k, "", n, extra)]),
  ];
}

/** Production, roughly: age known for about a quarter. */
const PRODUCTION: CoverageRow = { matched: 1220, non_leads: 12, age_total: 1220, age_known: 322, age_implausible: 3 };

describe("unknown values", () => {
  const rows = grouped([["age2", 100], [UNKNOWN, 898], ["age0", 222]]);

  it("keeps them as their own bucket, last, and shows every band even at zero", () => {
    const r = shapeResult(widget(), rows, PRODUCTION, NOW);
    expect(r.groups.map((g) => [g.label, g.total.value, g.kind])).toEqual([
      ["Under 25", 222, "value"],
      ["25–34", 0, "value"],
      ["35+", 100, "value"],
      ["Age unknown", 898, "unknown"],
    ]);
    expect(r.groups.reduce((a, g) => a + g.total.records, 0)).toBe(r.total.records);
  });

  it("says how much of the data the answer rests on", () => {
    const [line] = coverageLines(widget(), PRODUCTION);
    expect(line).toMatchObject({ field: "age", known: 322, total: 1220 });
    expect(line.text).toBe(
      "Age known for 322 of 1,220 leads · 3 with an impossible age on the guest card (under 10 or over 100) counted as unknown",
    );
  });

  it("says what a filter leaves out, or keeps", () => {
    const filters = { date: { preset: "all" as const }, age: { min: 30, max: 50, includeUnknown: false } };
    expect(coverageLines(widget({ filters }), PRODUCTION)[0].text).toContain("the filter leaves out the 898 with no known age");
    const keep = { ...filters, age: { ...filters.age, includeUnknown: true } };
    expect(coverageLines(widget({ filters: keep }), PRODUCTION)[0].text).toContain("the filter keeps the 898 with no known age");
  });

  it("words coverage for guests, and for lost leads", () => {
    const c = { city_total: 1, city_known: 0 };
    expect(coverageLines(widget({ metric: "guests", groupBy: "city" }), c)[0].text).toBe("City known for 0 of 1 guest");
    expect(coverageLines(widget({ groupBy: "lost_reason" }), { lost_reason_total: 40, lost_reason_known: 5 })[0].text).toBe(
      "Lost reason recorded for 5 of 40 lost leads",
    );
  });

  it("notes the Non-Leads left out and that health records aren't read", () => {
    const r = shapeResult(widget(), rows, PRODUCTION, NOW);
    expect(r.notes.join(" ")).toContain("Not counted: 12 in the Non-Leads column");
    expect(r.notes.join(" ")).toContain("Health records are not read");
    expect(shapeResult(widget({ includeNonLeads: true }), rows, PRODUCTION, NOW).notes.join(" ")).not.toContain("Not counted");
  });

  it("says when Lost / Dead is left out, and drops its empty bar", () => {
    const coverage = { ...PRODUCTION, lost_left_out: 7 };
    const w = widget({ groupBy: "stage", excludeLost: true });
    const r = shapeResult(w, grouped([["new_lead", 5]]), coverage, NOW);
    expect(r.groups.map((g) => g.key)).not.toContain("lost");
    expect(r.filterSummary).toEqual(["Lost / Dead left out"]);
    expect(r.notes.join(" ")).toContain("Not counted: 7 in Lost / Dead, deleted leads among them.");
    const all = shapeResult(widget({ groupBy: "stage" }), grouped([["new_lead", 5]]), coverage, NOW);
    expect(all.groups.map((g) => g.key)).toContain("lost");
    expect(all.notes.join(" ")).toContain("Deleted leads count as Lost / Dead");
    expect(all.notes.join(" ")).not.toContain("in Lost / Dead, deleted");
  });

  it("only draws the bands an age filter can reach", () => {
    const filters = { date: { preset: "all" as const }, age: { min: 36, max: 60, includeUnknown: false } };
    const r = shapeResult(widget({ filters }), grouped([["age2", 5]]), PRODUCTION, NOW);
    expect(r.groups.map((g) => g.label)).toEqual(["35+"]);
  });
});

describe("filters in words", () => {
  it("travel with the answer and the download", () => {
    const filters = {
      date: { preset: "all" as const },
      age: { min: 30, max: null, includeUnknown: true },
      cities: ["new delhi", UNKNOWN],
      sources: ["walk_in" as const],
      staff: ["sub-1", "sub-2", UNKNOWN],
    };
    const r = shapeResult(widget({ filters }), grouped([["age1", 2]]), PRODUCTION, NOW);
    expect(r.filterSummary).toEqual([
      "Age 30 and over or unknown",
      "City: New Delhi, City unknown",
      "Source: Walk-in",
      "Assigned to: 2 selected staff members or Unassigned",
    ]);
    expect(resultCsv("t", r)).toContain("Filtered to — Age 30 and over or unknown; City: New Delhi");
    expect(shapeResult(widget(), [row(null, null, 0)], {}, NOW).filterSummary).toEqual([]);
  });
});

describe("ordering and rates", () => {
  it("orders open-ended groups by size, then Other, then unknown", () => {
    const rows = grouped([
      [UNKNOWN, 500],
      [OTHER, 90, { g_members: 14 }],
      ["pune", 5, { g_label: "Pune" }],
      ["hyderabad", 40, { g_label: "Hyderabad" }],
    ]);
    const r = shapeResult(widget({ groupBy: "city" }), rows, {}, NOW);
    expect(r.groups.map((g) => g.label)).toEqual(["Hyderabad", "Pune", "Other (14 more)", "City unknown"]);
  });

  it("works out conversion, and leaves it blank with nothing to divide by", () => {
    const rows = grouped([["age0", 3, { won: 1 }]]);
    const r = shapeResult(widget({ metric: "conversion_rate" }), rows, PRODUCTION, NOW);
    expect(r.format).toBe("percent");
    expect(r.groups.map((g) => g.total.value)).toEqual([33.3, null, null]);
    const table = resultTable(r);
    expect(table.headers).toEqual(["Age group", "Conversion rate", "Booked or converted", "Leads"]);
    expect(table.rows[0].cells).toEqual([33.3, 1, 3]);
  });

  it("draws stages in board order", () => {
    const r = shapeResult(widget({ groupBy: "stage" }), grouped([["lost", 9], ["new_lead", 1]]), {}, NOW);
    expect(r.groups[0].label).toBe("New Lead");
    expect(r.groups.at(-1)?.label).toBe("Lost / Dead");
    expect(r.groups.map((g) => g.key)).not.toContain("non_leads");
    expect(r.groups.map((g) => g.key)).not.toContain("contacted");
  });

  it("lines series up with their cells and fills the gaps with zero", () => {
    const rows = [
      row(null, null, 6),
      row("age0", null, 4), row("age1", null, 2),
      row(null, "whatsapp", 5), row(null, "instagram", 1),
      row("age0", "whatsapp", 3), row("age0", "instagram", 1), row("age1", "whatsapp", 2),
    ];
    const r = shapeResult(widget({ splitBy: "source", chart: "stacked_bar" }), rows, {}, NOW);
    expect(r.series.map((s) => s.label)).toEqual(["WhatsApp", "Instagram"]);
    expect(r.groups.map((g) => g.values.map((c) => c.value))).toEqual([[3, 1], [2, 0], [0, 0]]);
  });

  it("says when the last period is not over yet", () => {
    const monthly = widget({ groupBy: "month", chart: "line" });
    expect(shapeResult(monthly, grouped([["2026-11-01", 90], ["2026-12-01", 2]]), {}, NOW).caveats).toEqual([
      "Dec 2026 is still in progress.",
    ]);
    const past = widget({ groupBy: "month", chart: "line", filters: { date: { preset: "last_month" } } });
    expect(shapeResult(past, grouped([["2026-11-01", 90]]), {}, NOW).caveats).toEqual([]);
  });

  it("warns when a percentage rests on a handful, and shows every base", () => {
    const rows = [
      row(null, null, 41, { won: 5 }),
      row("age0", null, 41, { won: 5 }),
      row(null, "female", 1, { won: 1 }), row(null, "male", 40, { won: 4 }),
      row("age0", "female", 1, { won: 1 }), row("age0", "male", 40, { won: 4 }),
    ];
    const r = shapeResult(widget({ metric: "conversion_rate", splitBy: "gender" }), rows, {}, NOW);
    expect(r.caveats).toEqual(["One percentage here rests on fewer than 10 leads — check its count before relying on it."]);
    const table = resultTable(r);
    expect(table.headers.slice(1, 5)).toEqual(["Female", "Female — leads", "Male", "Male — leads"]);
    expect(table.rows[0].cells.slice(0, 4)).toEqual([100, 1, 10, 40]);
    expect(table.totalRow?.slice(0, 4)).toEqual([100, 1, 10, 40]);
  });

  it("has nothing to draw when nothing matched", () => {
    const r = shapeResult(widget(), [row(null, null, 0)], {}, NOW);
    expect(r.groups).toEqual([]);
    expect(r.total.value).toBe(0);
  });
});

describe("the download", () => {
  const r = shapeResult(widget({ groupBy: "city" }), grouped([["x", 2, { g_label: '=HYPERLINK("http://evil")' }], [UNKNOWN, 3]]), { city_total: 5, city_known: 2 }, NOW);

  it("can't run a formula typed into a city box", () => {
    const csv = resultCsv("Cities", r);
    expect(csv).toContain(`"'=HYPERLINK(""http://evil"")"`);
    expect(safeCsvText("+91 98")).toBe("'+91 98");
    expect(safeCsvText("Pune")).toBe("Pune");
  });

  it("keeps the unknowns and the coverage line with the numbers", () => {
    const csv = resultCsv("Cities", r);
    expect(csv).toContain(`"City unknown","3"`);
    expect(csv).toContain(`"Total","5"`);
    expect(csv).toContain("City known for 2 of 5 leads");
    expect(csvFilename("Top cities / this year!")).toBe("top-cities-this-year.csv");
  });
});

describe("axis helpers", () => {
  it("makes round ticks, whole for counts and capped for percentages", () => {
    expect(axisTicks(0, false)).toEqual([0, 1, 2, 3, 4]);
    expect(axisTicks(87, false)).toEqual([0, 25, 50, 75, 100]);
    expect(axisTicks(1220, false).at(-1)).toBeGreaterThanOrEqual(1220);
    expect(axisTicks(99, true).at(-1)).toBe(100);
  });

  it("wraps a name over two lines or gives up, never cuts it", () => {
    expect(wrapLabel("Female", 60)).toEqual(["Female"]);
    expect(wrapLabel("Booking Confirmed", 70)).toEqual(["Booking", "Confirmed"]);
    expect(wrapLabel("Thiruvananthapuram", 50)).toBeNull();
    expect(labelStride(52, 10, 9)).toBeGreaterThan(1);
  });
});

describe("visit answers", () => {
  const visits = (over: Partial<Widget> = {}): Widget => ({
    ...blankWidget("v", "visits"),
    title: "t",
    ageBands: [25, 35],
    ...over,
  });

  it("says what was left out, with the chart and in the download", () => {
    const r = shapeResult(visits(), grouped([["age1", 4]]), { no_shows: 3, upcoming: 12, undated: 1 }, NOW);
    expect(r.excluded).toEqual([
      "3 who didn't arrive",
      "12 upcoming arrivals (after today)",
      "1 visit with no arrival date, which the date range can't place",
    ]);
    expect(resultCsv("t", r)).toContain("Left out — 3 who didn't arrive; 12 upcoming arrivals");
    expect(shapeResult(visits(), grouped([["age1", 4]]), {}, NOW).excluded).toEqual([]);
  });

  it("words coverage in visits, visitors and overnight visits", () => {
    const age = { age_total: 1170, age_known: 1018, age_implausible: 2 };
    expect(coverageLines(visits(), age)[0].text).toBe(
      "Age known for 1,018 of 1,170 visits · 2 with an impossible age on the guest list (under 1 or over 100) counted as unknown",
    );
    expect(coverageLines(visits({ metric: "visitors", groupBy: "city" }), { city_total: 9, city_known: 2 })[0].text).toBe(
      "City known for 2 of 9 visitors (only a visit matched to a CRM guest can have it)",
    );
    const nights = coverageLines(visits({ metric: "avg_stay", groupBy: null, chart: "number" }), { nights_total: 1, nights_known: 1 });
    expect(nights[0].text).toBe("Number of nights known for 1 of 1 overnight visit");
  });

  it("averages nights over overnight visits, to one decimal", () => {
    const rows = grouped([["paid", 4, { nights: 7, stays: 3 }], ["complimentary", 1]]);
    const r = shapeResult(visits({ metric: "avg_stay", groupBy: "payment_type" }), rows, {}, NOW);
    expect(r.format).toBe("nights");
    expect(r.groups.map((g) => [g.label, g.total.value])).toEqual([
      ["Paid", 2.3],
      ["Complimentary", null],
      ["Gift voucher", null],
    ]);
    expect(resultTable(r).headers).toEqual(["Payment type", "Average length of stay (nights)", "Overnight visits of known length"]);
  });

  it("draws the empty lengths of stay between the shortest and longest, no further", () => {
    const rows = grouped([["n3", 2], ["n1", 1], [UNKNOWN, 1]]);
    const r = shapeResult(visits({ groupBy: "nights" }), rows, {}, NOW);
    expect(r.groups.map((g) => g.label)).toEqual(["1 night", "2 nights", "3 nights", "Length unknown"]);
  });

  it("names folded nationalities from the list and others as written", () => {
    const rows = grouped([["united states", 3], ["nri", 1, { g_label: "NRI" }], [UNKNOWN, 2]]);
    const r = shapeResult(visits({ groupBy: "nationality" }), rows, {}, NOW);
    expect(r.groups.map((g) => g.label)).toEqual(["United States", "NRI", "Nationality unknown"]);
    expect(r.unit).toBe("visits");
  });

  it("explains how visitors are told apart, and companions on one number", () => {
    const r = shapeResult(visits({ metric: "repeat_visitors", groupBy: "month" }), [row(null, null, 0)], { shared_contact: 5 }, NOW);
    const notes = r.notes.join(" ");
    expect(notes).toContain("two or more different dates");
    expect(notes).toContain("5 visits share a guest record, phone or name");
  });
});
