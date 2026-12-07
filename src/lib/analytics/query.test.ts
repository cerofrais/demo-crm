import { describe, expect, it } from "vitest";
import {
  activeFilters,
  buildCoverageQuery,
  buildDataQuery,
  coverageFields,
  foldLimit,
  utcLiteral,
} from "./query";
import { widgetSchema, UNKNOWN, type Widget } from "./schema";
import { blankWidget } from "./templates";

const NOW = new Date("2026-12-01T06:00:00.000Z");
const widget = (over: Partial<Widget> = {}): Widget => ({ ...blankWidget("w"), title: "t", ...over });

const EVIL = `'; DROP TABLE "Guest"; --`;
const filtered = widget({
  groupBy: "city",
  splitBy: "tag",
  chart: "table",
  title: EVIL,
  filters: {
    date: { preset: "custom", from: "2026-08-01", to: "2026-08-31" },
    age: { min: 30, max: 50, includeUnknown: false },
    genders: ["female"],
    cities: [EVIL, "Pune"],
    sources: ["instagram"],
    stages: ["lost"],
    campaigns: [EVIL],
    tags: [EVIL],
    staff: [EVIL],
  },
});

describe("query building", () => {
  it("sends every client value as a parameter, never as SQL text", () => {
    expect(widgetSchema.safeParse(filtered).success).toBe(true);
    for (const q of [buildDataQuery(filtered, NOW), buildCoverageQuery(filtered, NOW)]) {
      expect(q.sql).not.toContain("DROP TABLE");
      expect(q.sql.toLowerCase()).not.toContain("drop table");
      expect(q.sql).not.toContain("pune");
      expect(q.values).toContain(EVIL); // tags and staff ids, untouched
      expect(q.values).toContain(EVIL.toLowerCase().replace(/[ ,.;]+$/, "")); // cities, normalised
      expect(q.values).toContain("pune");
      expect(q.values).toContain("instagram");
      expect(q.values).toContain(30);
    }
  });

  it("has the same SQL text whatever the values are", () => {
    const other = { ...filtered, filters: { ...filtered.filters, cities: ["a", "b"], tags: ["c"], staff: ["d"], campaigns: ["e"] } };
    expect(buildDataQuery(other, NOW).sql).toBe(buildDataQuery(filtered, NOW).sql);
  });

  it("bounds dates by IST midnight, as naive UTC text", () => {
    const q = buildDataQuery(filtered, NOW);
    expect(q.values).toContain("2026-07-31 18:30:00.000");
    expect(q.values).toContain("2026-08-31 18:30:00.000");
    expect(utcLiteral(NOW)).toBe("2026-12-01 06:00:00.000");
    expect(q.sql).toContain(`::timestamp`);
  });

  it("counts deleted leads as lost but never merged ones, and never reads health data", () => {
    const q = buildDataQuery(filtered, NOW);
    expect(q.sql).toContain(`(e."deletedAt" IS NULL AND g."deletedAt" IS NULL)`);
    expect(q.sql).toContain(`m."sourceEnquiryId" = e.id AND m."undoneAt" IS NULL`);
    expect(q.sql).toContain(`e.stage::text IN ('staff', 'non_leads')`);
    for (const table of ["HealthProfile", "ClinicalForm", "encryptedData", "intakeNotes", '"Message"', '"Note"']) {
      expect(q.sql).not.toContain(table);
    }
  });

  it("leaves Non-Leads out unless asked by switch or stage filter", () => {
    const excluded = "(stage NOT IN ('non_leads')) AS pass_lead";
    expect(buildDataQuery(widget(), NOW).sql).toContain(excluded);
    expect(buildDataQuery(widget({ includeNonLeads: true }), NOW).sql).not.toContain(excluded);
    const named = widget({ filters: { date: { preset: "all" }, stages: ["non_leads"] } });
    expect(buildDataQuery(named, NOW).sql).not.toContain(excluded);
  });

  it("leaves Lost / Dead out only when asked, and never from a question about it", () => {
    const sql = (over: Partial<Widget>) => buildDataQuery(widget(over), NOW).sql;
    expect(sql({})).not.toContain("'lost') AS pass_lead");
    expect(sql({ excludeLost: true })).toContain("(stage NOT IN ('non_leads', 'lost')) AS pass_lead");
    expect(sql({ excludeLost: true, includeNonLeads: true })).toContain("(stage NOT IN ('lost')) AS pass_lead");
    expect(sql({ excludeLost: true, groupBy: "lost_reason" })).toContain("(stage NOT IN ('non_leads')) AS pass_lead");
    const named = { excludeLost: true, filters: { date: { preset: "all" as const }, stages: ["lost" as const] } };
    expect(sql(named)).toContain("(stage NOT IN ('non_leads')) AS pass_lead");
  });

  it("restricts lost-reason questions to lost leads", () => {
    expect(buildDataQuery(widget({ groupBy: "lost_reason" }), NOW).sql).toContain("ELSE 'lost' END = 'lost'");
    expect(buildDataQuery(widget(), NOW).sql).not.toContain("ELSE 'lost' END = 'lost'");
  });

  it("keeps or drops the unknowns exactly as the filter says", () => {
    const only = (filters: Partial<Widget["filters"]>) => activeFilters(widget({ filters: { date: { preset: "all" }, ...filters } }));
    expect(only({ cities: ["pune"] })[0]).toMatchObject({ field: "city", keepsUnknown: false });
    expect(only({ cities: [UNKNOWN] })[0].sql.sql).toContain("city_key IS NULL");
    expect(only({ age: { min: 30, max: null, includeUnknown: true } })[0].sql.sql).toContain("TRUE");
    expect(only({ age: { min: null, max: null, includeUnknown: true } })).toEqual([]);
    expect(only({ tags: [] })).toEqual([]);
    // Filtering on something that can match nothing must match nothing, not everything.
    expect(only({ cities: ["NA"] })[0].sql.sql).toBe("FALSE");
  });

  it("measures coverage for every field grouped, split or filtered on", () => {
    expect(coverageFields(widget())).toEqual(["age"]);
    expect(coverageFields(widget({ groupBy: "month", splitBy: "source" }))).toEqual(["source"]);
    expect(coverageFields(filtered)).toEqual(["age", "gender", "city", "source", "stage", "campaign", "tag", "staff"]);
    expect(coverageFields(widget({ groupBy: null, chart: "number" }))).toEqual([]);
  });

  it("measures a field's coverage without that field's own filter", () => {
    const sql = buildCoverageQuery(
      widget({ groupBy: "city", filters: { date: { preset: "all" }, age: { min: 30, max: null, includeUnknown: false } } }),
      NOW,
    ).sql;
    expect(sql).toContain("(count(*) FILTER (WHERE pass_lead))::int AS age_total");
    expect(sql).toContain("(count(*) FILTER (WHERE pass_age AND pass_lead))::int AS city_total");
    expect(sql).toContain("age_implausible");
  });

  it("counts distinct guests when guests are asked for", () => {
    expect(buildCoverageQuery(widget({ metric: "guests" }), NOW).sql).toContain(`count(DISTINCT "guestId") FILTER`);
    const sql = buildDataQuery(widget({ metric: "guests" }), NOW).sql;
    expect(sql).toContain(`f."guestId" AS person`);
    expect(sql).toContain("(count(DISTINCT person))::int AS people");
  });

  it("folds only long tails, and nothing in a download until far past real data", () => {
    expect(foldLimit(widget(), "group", false)).toBeNull(); // age bands
    expect(foldLimit(widget({ groupBy: "month" }), "group", false)).toBeNull();
    expect(foldLimit(widget({ groupBy: "city", limit: 15 }), "group", false)).toBe(15);
    expect(foldLimit(widget({ groupBy: "city", chart: "donut", limit: 15 }), "group", false)).toBe(6);
    expect(foldLimit(widget({ groupBy: "stage" }), "group", false)).toBeNull();
    expect(foldLimit(widget({ splitBy: "stage" }), "split", false)).toBe(7);
    expect(foldLimit(widget({ groupBy: "city" }), "group", true)).toBe(5000);
  });

  it("reads tags only when a widget needs them", () => {
    expect(buildDataQuery(widget(), NOW).sql).not.toContain("unnest");
    expect(buildDataQuery(widget({ groupBy: "tag" }), NOW).sql).toContain("unnest");
  });
});

describe("visit query building", () => {
  const visits = (over: Partial<Widget> = {}): Widget => ({
    ...blankWidget("v", "visits"),
    title: "t",
    ...over,
  });
  const everything = visits({
    groupBy: "nationality",
    splitBy: "source",
    chart: "table",
    filters: {
      date: { preset: "custom", from: "2026-08-01", to: "2026-08-31" },
      age: { min: 5, max: 50, includeUnknown: false },
      genders: ["female"],
      cities: [EVIL],
      sources: ["instagram"],
      paymentTypes: ["gift_voucher"],
      occupancies: [EVIL],
      nationalities: ["U.S.A.", EVIL],
      visitKinds: ["day"],
      visitorTypes: ["repeat"],
      crmMatch: ["matched"],
    },
  });
  const queries = [buildDataQuery(everything, NOW), buildCoverageQuery(everything, NOW)];

  it("sends every value as a parameter, folding nationalities first", () => {
    expect(widgetSchema.safeParse(everything).success).toBe(true);
    for (const q of queries) {
      expect(q.sql).not.toContain("DROP TABLE");
      expect(q.sql.toLowerCase()).not.toContain("drop table");
      expect(q.values).toContain("united states");
      expect(q.values).toContain("gift_voucher");
      expect(q.values).not.toContain("U.S.A.");
    }
  });

  it("never reads the free-text remarks, e-mail addresses or health data", () => {
    for (const q of queries) {
      for (const column of ["details", "email", "issues", "HealthProfile", "ClinicalForm", "intakeNotes"]) {
        expect(q.sql).not.toContain(column);
      }
    }
  });

  it("only uses names and phone numbers to tell visitors apart", () => {
    for (const q of queries) {
      // Everything before the history CTE builds the visitor key; after it,
      // neither column is mentioned again.
      const after = q.sql.slice(q.sql.indexOf("history AS ("));
      expect(after).not.toContain("guestName");
      expect(after).not.toContain("phone");
    }
  });

  it("compares arrival dates as dates, with no time-zone shifting", () => {
    const q = buildDataQuery(everything, NOW);
    expect(q.values).toContain("2026-08-01");
    expect(q.values).toContain("2026-08-31");
    expect(q.sql).not.toContain("make_interval");
    expect(q.sql).not.toMatch(/AT TIME ZONE/i);
    expect(buildDataQuery(visits({ groupBy: "month" }), NOW).sql).toContain("date_trunc('month', f.arrival::timestamp)");
  });

  it("leaves out no-shows and upcoming arrivals unless asked", () => {
    const sql = (w: Widget) => buildDataQuery(w, NOW).sql;
    expect(sql(visits())).toContain("(NOT no_show) AS pass_arrived");
    expect(sql(visits())).toContain("AS pass_upcoming");
    expect(sql(visits({ includeNoShows: true }))).toContain("TRUE AS pass_arrived");
    expect(sql(visits({ includeUpcoming: true }))).toContain("TRUE AS pass_upcoming");
  });

  it("looks up lead sources only when a widget asks about them", () => {
    expect(buildDataQuery(visits(), NOW).sql).not.toContain('"Enquiry"');
    expect(buildDataQuery(visits({ groupBy: "source" }), NOW).sql).toContain('"Enquiry"');
  });

  it("owns up to nights whenever it adds them up", () => {
    expect(coverageFields(visits({ metric: "guest_nights", groupBy: "month" }))).toEqual(["arrival_date", "nights"]);
    expect(coverageFields(visits({ metric: "avg_stay", groupBy: null, chart: "number" }))).toEqual(["nights"]);
    expect(buildCoverageQuery(visits({ metric: "avg_stay" }), NOW).sql).toContain("AND NOT day_visit");
  });
});
