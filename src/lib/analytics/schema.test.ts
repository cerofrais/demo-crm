import { describe, expect, it } from "vitest";
import { EnquiryStage, LeadSource, VisitPaymentType } from "@prisma/client";
import { finishDraft, reconcile, suggestTitle, switchDataset } from "./draft";
import {
  allowedCharts,
  createDashboardSchema,
  DATASETS,
  dimensionsFor,
  metricsFor,
  parseStoredWidgets,
  PAYMENT_TYPE_IDS,
  queryRequestSchema,
  SOURCE_IDS,
  splitDimensionsFor,
  STAGE_VALUE_IDS,
  updateDashboardSchema,
  widgetListSchema,
  widgetSchema,
  type Widget,
} from "./schema";
import { blankWidget, starterWidgets } from "./templates";

const widget = (over: Record<string, unknown> = {}) => ({ ...blankWidget("w1"), title: "A question", ...over });
const ok = (over: Record<string, unknown>) => widgetSchema.safeParse(widget(over)).success;

describe("the widget schema", () => {
  it("accepts the starter dashboard, which leads with leads by age group", () => {
    const widgets = starterWidgets();
    expect(widgetListSchema.safeParse(widgets).success).toBe(true);
    expect(widgets.some((w) => w.metric === "leads" && w.groupBy === "age_group" && !w.splitBy)).toBe(true);
    expect(widgets.some((w) => w.groupBy === "age_group" && w.splitBy === "source")).toBe(true);
  });

  it("knows every stage and source the database does", () => {
    expect([...STAGE_VALUE_IDS].sort()).toEqual(Object.values(EnquiryStage).sort());
    // google_sheets stays in the database's enum but is not offered: no lead
    // has it.
    expect([...SOURCE_IDS].sort()).toEqual(Object.values(LeadSource).filter((s) => s !== "google_sheets").sort());
  });

  it("only takes enumerated metrics, dimensions and charts", () => {
    expect(ok({ metric: "revenue" })).toBe(false);
    expect(ok({ metric: "count(*)" })).toBe(false);
    expect(ok({ groupBy: 'g."phone"' })).toBe(false);
    expect(ok({ groupBy: "phone" })).toBe(false);
    expect(ok({ splitBy: "month" })).toBe(false);
    expect(ok({ chart: "pie" })).toBe(false);
  });

  it("rejects unknown keys anywhere, so nothing rides along", () => {
    expect(ok({ sql: "select 1" })).toBe(false);
    expect(ok({ filters: { date: { preset: "all" }, where: "1=1" } })).toBe(false);
    expect(ok({ filters: { date: { preset: "all", column: "createdAt" } } })).toBe(false);
    expect(ok({ filters: { date: { preset: "all" }, age: { min: 20, max: 30, includeUnknown: false, x: 1 } } })).toBe(false);
    expect(queryRequestSchema.safeParse({ widget: widget(), sql: "x" }).success).toBe(false);
  });

  it("checks filter values", () => {
    const filters = (extra: object) => ({ filters: { date: { preset: "all" }, ...extra } });
    expect(ok(filters({ sources: ["instagram"] }))).toBe(true);
    expect(ok(filters({ sources: ["instagram' OR 1=1"] }))).toBe(false);
    expect(ok(filters({ stages: ["archived"] }))).toBe(false);
    expect(ok(filters({ genders: ["__unknown__", "female"] }))).toBe(true);
    expect(ok(filters({ genders: ["yes"] }))).toBe(false);
    expect(ok(filters({ cities: ["x".repeat(121)] }))).toBe(false);
    expect(ok(filters({ tags: Array(41).fill("a") }))).toBe(false);
    expect(ok(filters({ age: { min: 50, max: 30, includeUnknown: false } }))).toBe(false);
    expect(ok(filters({ age: { min: 3, max: null, includeUnknown: false } }))).toBe(false);
  });

  it("checks custom dates", () => {
    const date = (d: object) => ({ filters: { date: d } });
    expect(ok(date({ preset: "custom", from: "2026-01-01", to: "2026-01-01" }))).toBe(true);
    expect(ok(date({ preset: "custom", from: "2026-01-01" }))).toBe(false);
    expect(ok(date({ preset: "custom", from: "2026-02-02", to: "2026-02-01" }))).toBe(false);
    expect(ok(date({ preset: "custom", from: "2026-02-30", to: "2026-03-01" }))).toBe(false);
    expect(ok(date({ preset: "custom", from: "1900-01-01", to: "2026-03-01" }))).toBe(false);
    expect(ok(date({ preset: "forever" }))).toBe(false);
  });

  it("checks age bands", () => {
    expect(ok({ ageBands: [30] })).toBe(true);
    expect(ok({ ageBands: [] })).toBe(false);
    expect(ok({ ageBands: [40, 30] })).toBe(false);
    expect(ok({ ageBands: [30, 30] })).toBe(false);
    expect(ok({ ageBands: [5] })).toBe(false);
    expect(ok({ ageBands: [20, 30, 40, 50, 60, 70, 80] })).toBe(false);
    expect(ok({ ageBands: [30.5] })).toBe(false);
  });

  it("refuses combinations that would draw a misleading chart", () => {
    // A rate by the thing that decides it.
    expect(ok({ metric: "conversion_rate", groupBy: "stage" })).toBe(false);
    expect(ok({ metric: "won", groupBy: "lost_reason" })).toBe(false);
    // Percentages are not parts of a whole.
    expect(ok({ metric: "conversion_rate", chart: "donut" })).toBe(false);
    expect(ok({ metric: "conversion_rate", splitBy: "source", chart: "stacked_bar" })).toBe(false);
    // Overlapping buckets can't be parts of a whole either.
    expect(ok({ groupBy: "tag", chart: "donut" })).toBe(false);
    expect(ok({ metric: "guests", groupBy: "source", chart: "donut" })).toBe(false);
    expect(ok({ metric: "guests", groupBy: "gender", chart: "donut" })).toBe(true);
    expect(ok({ splitBy: "tag", chart: "stacked_bar" })).toBe(false);
    expect(ok({ metric: "guests", splitBy: "source", chart: "stacked_bar" })).toBe(false);
    expect(ok({ splitBy: "source", chart: "stacked_bar" })).toBe(true);
    expect(ok({ chart: "stacked_bar" })).toBe(false);
    expect(ok({ splitBy: "source", chart: "donut" })).toBe(false);
    expect(ok({ groupBy: "month", chart: "donut" })).toBe(false);
    // Lines are for time.
    expect(ok({ chart: "line" })).toBe(false);
    expect(ok({ groupBy: "week", chart: "line" })).toBe(true);
    expect(ok({ groupBy: "weekday", chart: "line" })).toBe(false);
    // Numbers have no grouping; everything else needs one.
    expect(ok({ chart: "number" })).toBe(false);
    expect(ok({ groupBy: null, chart: "bar" })).toBe(false);
    expect(ok({ groupBy: null, splitBy: "city", chart: "number" })).toBe(false);
    expect(ok({ splitBy: "age_group", chart: "bar" })).toBe(false);
  });

  it("always has some chart for an allowed metric, grouping and split", () => {
    for (const dataset of DATASETS) {
      for (const metric of metricsFor(dataset)) {
        for (const groupBy of dimensionsFor(dataset)) {
          for (const splitBy of [null, ...splitDimensionsFor(dataset)]) {
            const fixed = reconcile({ ...blankWidget("w1", dataset), metric, groupBy, splitBy });
            const what = `${metric} ${groupBy} ${splitBy}`;
            expect(allowedCharts(fixed.metric, fixed.groupBy, fixed.splitBy), what).toContain(fixed.chart);
            expect(widgetSchema.safeParse(finishDraft(fixed)).success, what).toBe(true);
          }
        }
      }
    }
  });

  it("names an untitled widget and drops empty filters", () => {
    const draft = widget({ title: "  ", splitBy: "source", chart: "stacked_bar", filters: { date: { preset: "all", from: "2026-01-01" }, cities: [], age: { min: null, max: null, includeUnknown: true } } }) as Widget;
    expect(suggestTitle(draft)).toBe("Leads received by age group and lead source");
    expect(finishDraft(draft)).toMatchObject({ title: "Leads received by age group and lead source", filters: { date: { preset: "all" } } });
    expect(Object.keys(finishDraft(draft).filters)).toEqual(["date"]);
  });
});

describe("the two data sources", () => {
  const visit = (over: Record<string, unknown> = {}) => ({ ...blankWidget("v", "visits"), title: "Visits", ...over });
  const good = (over: Record<string, unknown>) => widgetSchema.safeParse(visit(over)).success;
  const filtered = (extra: object) => ({ filters: { date: { preset: "all" }, ...extra } });

  it("knows every payment type, with the database's unknown as the unknown bucket", () => {
    expect([...PAYMENT_TYPE_IDS, "unknown"].sort()).toEqual(Object.values(VisitPaymentType).sort());
  });

  it("keeps each source to its own metrics, groupings, filters and switches", () => {
    expect(good({})).toBe(true);
    expect(good({ metric: "leads" })).toBe(false);
    expect(good({ groupBy: "stage" })).toBe(false);
    expect(good({ splitBy: "campaign" })).toBe(false);
    expect(good(filtered({ stages: ["lost"] }))).toBe(false);
    expect(good(filtered({ paymentTypes: ["paid", "__unknown__"] }))).toBe(true);
    expect(good(filtered({ paymentTypes: ["barter"] }))).toBe(false);
    expect(good({ includeNonLeads: true })).toBe(false);
    expect(good({ excludeLost: true })).toBe(false);
    expect(ok({ excludeLost: true })).toBe(true);
    expect(good({ includeNoShows: true, includeUpcoming: true })).toBe(true);
    expect(ok({ metric: "visits" })).toBe(false);
    expect(ok({ groupBy: "payment_type" })).toBe(false);
    expect(ok({ includeUpcoming: true })).toBe(false);
    expect(ok({ filters: { date: { preset: "all" }, nationalities: ["india"] } })).toBe(false);
    expect(good({ groupBy: "details" })).toBe(false);
  });

  it("lets a visit filter reach children, but not a lead filter", () => {
    const age = { age: { min: 3, max: 12, includeUnknown: false } };
    expect(good(filtered(age))).toBe(true);
    expect(ok(filtered(age))).toBe(false);
  });

  it("refuses visit charts that would mislead", () => {
    expect(good({ metric: "avg_stay", chart: "donut", groupBy: "payment_type" })).toBe(false);
    expect(good({ metric: "avg_stay", splitBy: "occupancy", chart: "stacked_bar" })).toBe(false);
    expect(good({ metric: "avg_stay", groupBy: "nights" })).toBe(false);
    expect(good({ metric: "repeat_visitors", groupBy: "visitor_type" })).toBe(false);
    // A visitor can pay one way in March and another in May.
    expect(good({ metric: "visitors", groupBy: "payment_type", chart: "donut" })).toBe(false);
    expect(good({ metric: "visitors", groupBy: "gender", chart: "donut" })).toBe(true);
    expect(good({ metric: "visits", groupBy: "payment_type", chart: "donut" })).toBe(true);
    expect(good({ metric: "guest_nights", groupBy: "month", splitBy: "payment_type", chart: "stacked_bar" })).toBe(true);
  });

  it("reads a widget saved before visits existed as a lead widget", () => {
    const { dataset, includeNoShows, includeUpcoming, excludeLost, ...old } = widget() as Widget;
    // Nor had one saved before Lost / Dead could be left out: it counts them.
    expect(widgetSchema.parse(old).excludeLost).toBe(false);
    expect(excludeLost).toBe(false);
    expect(widgetSchema.parse(old)).toMatchObject({ dataset: "leads", includeNoShows: false, includeUpcoming: false });
    expect([dataset, includeNoShows, includeUpcoming]).toEqual(["leads", false, false]);
  });

  it("has visit widgets on the starter dashboard", () => {
    const visits = starterWidgets().filter((w) => w.dataset === "visits");
    expect(visits.map((w) => [w.metric, w.groupBy, w.splitBy])).toEqual([
      ["visits", "month", "payment_type"],
      ["visits", "age_group", null],
      ["visits", "visitor_type", null],
      ["guest_nights", "month", null],
    ]);
  });

  it("carries what it can when a draft changes source, and stays valid", () => {
    const lead = widget({
      groupBy: "campaign",
      splitBy: "gender",
      chart: "bar",
      includeNonLeads: true,
      excludeLost: true,
      filters: { date: { preset: "today" }, stages: ["lost"], genders: ["female"], cities: ["pune"] },
    }) as Widget;
    const moved = switchDataset(lead, "visits");
    expect(moved).toMatchObject({ dataset: "visits", metric: "visits", groupBy: "age_group", splitBy: "gender", includeNonLeads: false, excludeLost: false });
    expect(moved.filters).toEqual({ date: { preset: "today" }, genders: ["female"] });
    expect(widgetSchema.safeParse(finishDraft(moved)).success).toBe(true);
    const child = switchDataset(visit(filtered({ age: { min: 2, max: 8, includeUnknown: false } })) as Widget, "leads");
    expect(widgetSchema.safeParse(finishDraft(child)).success).toBe(true);
    expect(suggestTitle({ ...moved, groupBy: "month", splitBy: "payment_type" })).toBe("Visits by arrival month and payment type");
  });
});

describe("dashboard input", () => {
  it("needs a name, and a version to save over", () => {
    expect(createDashboardSchema.safeParse({ name: "  " }).success).toBe(false);
    expect(createDashboardSchema.parse({ name: " Leads " })).toEqual({ name: "Leads", template: "blank" });
    expect(createDashboardSchema.safeParse({ name: "a", createdBySub: "someone" }).success).toBe(false);
    expect(updateDashboardSchema.safeParse({ name: "a" }).success).toBe(false);
    expect(updateDashboardSchema.safeParse({ name: "a", expectedUpdatedAt: "2026-12-01T00:00:00.000Z" }).success).toBe(true);
  });

  it("refuses two widgets with one id, and too many", () => {
    expect(widgetListSchema.safeParse([widget(), widget()]).success).toBe(false);
    expect(widgetListSchema.safeParse(Array.from({ length: 25 }, (_, i) => widget({ id: `w${i}` }))).success).toBe(false);
  });

  it("keeps the readable widgets of a stored dashboard and counts the rest", () => {
    const read = parseStoredWidgets([widget(), widget({ id: "w2", metric: "revenue" }), "junk", widget()]);
    expect(read.widgets.map((w) => w.id)).toEqual(["w1"]);
    expect(read.unreadable).toBe(3);
    expect(parseStoredWidgets({})).toEqual({ widgets: [], unreadable: 0 });
  });
});
