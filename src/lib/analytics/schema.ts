/**
 * What a widget is allowed to ask.
 *
 * The browser sends a DESCRIPTION — "count leads, by age group, split by
 * source, last 12 months" — and never anything that could become SQL. Every
 * metric, dimension, chart and date preset is an enumerated id from this
 * file; the server maps each id to its own SQL (see query.ts) and passes
 * every free value (a city, a tag, a staff id, a date) as a bound parameter.
 * Unknown keys are rejected rather than ignored, so a field nobody here
 * knows about cannot ride along into the stored dashboard either.
 *
 * There are two data sources: the lead pipeline ("leads") and the retreat's
 * visit history from the front office's guest list ("visits"). Each has its
 * own metrics, dimensions and filters, and a widget may not mix them.
 *
 * Client-safe: zod only, no database imports.
 */
import { z } from "zod";
import type { EnquiryStage, LeadSource, VisitPaymentType } from "@prisma/client";

// ---------------------------------------------------------------------------
// Vocabulary
// ---------------------------------------------------------------------------

export const DATASETS = ["leads", "visits"] as const;
export type Dataset = (typeof DATASETS)[number];

export const LEAD_METRICS = ["leads", "guests", "won", "conversion_rate"] as const;
export const VISIT_METRICS = ["visits", "visitors", "guest_nights", "avg_stay", "repeat_visitors"] as const;
export const METRICS = [...LEAD_METRICS, ...VISIT_METRICS] as const;
export type Metric = (typeof METRICS)[number];

export const LEAD_DIMENSIONS = [
  "age_group",
  "gender",
  "city",
  "source",
  "stage",
  "campaign",
  "tag",
  "staff",
  "month",
  "week",
  "weekday",
  "lost_reason",
] as const;

/** For visits, month, week and weekday are those of ARRIVAL, and gender, city
 *  and source come from the CRM guest the visit is matched to. */
export const VISIT_DIMENSIONS = [
  "month",
  "week",
  "weekday",
  "age_group",
  "payment_type",
  "occupancy",
  "nationality",
  "nights",
  "visit_kind",
  "visitor_type",
  "crm_match",
  "gender",
  "city",
  "source",
] as const;

export const DIMENSIONS = [
  ...LEAD_DIMENSIONS,
  "payment_type",
  "occupancy",
  "nationality",
  "nights",
  "visit_kind",
  "visitor_type",
  "crm_match",
] as const;
export type Dimension = (typeof DIMENSIONS)[number];

/** Dimensions usable as the second one. Time runs along the axis, never as
 *  the series: twelve months are not twelve colours anyone can tell apart. */
export const SPLIT_DIMENSIONS = [
  "age_group",
  "gender",
  "city",
  "source",
  "stage",
  "campaign",
  "tag",
  "staff",
  "lost_reason",
  "payment_type",
  "occupancy",
  "nationality",
  "nights",
  "visit_kind",
  "visitor_type",
  "crm_match",
] as const satisfies readonly Dimension[];
export type SplitDimension = (typeof SPLIT_DIMENSIONS)[number];

export function metricsFor(dataset: Dataset): readonly Metric[] {
  return dataset === "visits" ? VISIT_METRICS : LEAD_METRICS;
}
export function dimensionsFor(dataset: Dataset): readonly Dimension[] {
  return dataset === "visits" ? VISIT_DIMENSIONS : LEAD_DIMENSIONS;
}
export function splitDimensionsFor(dataset: Dataset): readonly SplitDimension[] {
  return SPLIT_DIMENSIONS.filter((d) => dimensionsFor(dataset).includes(d));
}

export const CHARTS = [
  "bar",
  "horizontal_bar",
  "stacked_bar",
  "line",
  "donut",
  "table",
  "number",
] as const;
export type ChartType = (typeof CHARTS)[number];

export const WIDGET_SIZES = ["small", "medium", "wide", "full"] as const;
export type WidgetSize = (typeof WIDGET_SIZES)[number];

export const DATE_PRESETS = [
  "all",
  "today",
  "last_7_days",
  "last_30_days",
  "last_90_days",
  "this_month",
  "last_month",
  "last_12_months",
  "this_year",
  "this_financial_year",
  "custom",
] as const;
export type DatePreset = (typeof DATE_PRESETS)[number];

/** Spelled out rather than imported from @prisma/client so this file stays
 *  loadable in the browser; the `satisfies` and the test keep it honest. */
export const SOURCE_IDS = [
  "website_form",
  "whatsapp",
  "instagram",
  "facebook",
  "referral",
  "walk_in",
  "phone",
  "email",
  "pre_arrival",
  "complimentary",
  "add_on",
  "google_search",
  "other",
] as const satisfies readonly Exclude<LeadSource, "google_sheets">[];

/** A website form as a source value: "form:<id>" (lib/website-forms.ts). */
const formSource = z.string().regex(/^form:[a-z0-9-]{1,48}$/);

export const STAGE_VALUE_IDS = [
  "new_lead",
  "contacted",
  "pricing_shared",
  "qualified",
  "rnr",
  "doctor_consultation",
  "payment_received",
  "booking_confirmed",
  "converted",
  "staff",
  "non_leads",
  "lost",
] as const satisfies readonly EnquiryStage[];

export const GENDER_IDS = ["female", "male", "other"] as const;

/** The database's "unknown" is not listed: it is the unknown bucket. */
export const PAYMENT_TYPE_IDS = ["paid", "complimentary", "gift_voucher"] as const satisfies readonly VisitPaymentType[];
export const OCCUPANCY_IDS = ["single", "double", "triple", "day_tour"] as const;
export const VISIT_KIND_IDS = ["overnight", "day"] as const;
export const VISITOR_TYPE_IDS = ["new", "repeat"] as const;
export const CRM_MATCH_IDS = ["matched", "unmatched"] as const;

/** A stay longer than this is a typing mistake. */
export const MAX_PLAUSIBLE_NIGHTS = 365;

/** Length of stay, in no more bands than there are colours. */
export const NIGHT_BANDS: { key: string; label: string; min: number }[] = [
  { key: "n0", label: "0 (day visit)", min: 0 },
  { key: "n1", label: "1 night", min: 1 },
  { key: "n2", label: "2 nights", min: 2 },
  { key: "n3", label: "3 nights", min: 3 },
  { key: "n4", label: "4–6 nights", min: 4 },
  { key: "n7", label: "7–13 nights", min: 7 },
  { key: "n14", label: "14 nights or more", min: 14 },
];

/** The key — in filters and in results — for "no value recorded". */
export const UNKNOWN = "__unknown__";
/** The key for a long tail folded together. Never a filter value. */
export const OTHER = "__other__";

// ---------------------------------------------------------------------------
// Age bands
// ---------------------------------------------------------------------------

/** Ages outside this range are treated as unknown: a guest aged 0 is a date
 *  of birth typed as today's date, and one aged 126 is a mistyped year. */
export const PLAUSIBLE_AGE_MIN = 10;
export const PLAUSIBLE_AGE_MAX = 100;
/** Children do come to stay, so an age written on the guest list is believed
 *  from 1 up. (A lead's date of birth is not: see above.) */
export const VISIT_AGE_MIN = 1;

export function minPlausibleAge(dataset: Dataset): number {
  return dataset === "visits" ? VISIT_AGE_MIN : PLAUSIBLE_AGE_MIN;
}

/** Each number is where a new band starts: [25, 35] reads
 *  "Under 25", "25–34", "35+". Seven bands at most, which is what the colour
 *  ramp can keep apart. */
export const MAX_AGE_BREAKPOINTS = 6;
export const DEFAULT_AGE_BREAKPOINTS: number[] = [25, 35, 45, 55, 65];

export const ageBreakpointsSchema = z
  .array(z.number().int().min(PLAUSIBLE_AGE_MIN + 1).max(PLAUSIBLE_AGE_MAX))
  .min(1, "Add at least one age to split on")
  .max(MAX_AGE_BREAKPOINTS, `At most ${MAX_AGE_BREAKPOINTS} split ages`)
  .refine((a) => a.every((v, i) => i === 0 || v > a[i - 1]), "Split ages must go from youngest to oldest, without repeats");

// ---------------------------------------------------------------------------
// Filters
// ---------------------------------------------------------------------------

export const MAX_FILTER_VALUES = 40;

/** A real calendar date, YYYY-MM-DD. */
const ymdSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Dates are YYYY-MM-DD")
  .refine((v) => {
    const d = new Date(`${v}T00:00:00.000Z`);
    return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
  }, "That date does not exist")
  .refine((v) => v >= "2000-01-01" && v <= "2100-12-31", "Date out of range");

export const dateFilterSchema = z
  .object({
    preset: z.enum(DATE_PRESETS),
    from: ymdSchema.optional(),
    to: ymdSchema.optional(),
  })
  .strict()
  .superRefine((d, ctx) => {
    if (d.preset !== "custom") return;
    if (!d.from || !d.to) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Pick both a start and an end date" });
    } else if (d.from > d.to) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "The start date is after the end date" });
    }
  });
export type DateFilter = z.infer<typeof dateFilterSchema>;

const ageValue = z.number().int().min(VISIT_AGE_MIN).max(PLAUSIBLE_AGE_MAX).nullable();

export const ageFilterSchema = z
  .object({
    min: ageValue,
    max: ageValue,
    /** Keep leads whose age is unknown alongside the range. */
    includeUnknown: z.boolean(),
  })
  .strict()
  .refine((a) => a.min == null || a.max == null || a.min <= a.max, "The youngest age is above the oldest");

const freeValues = (maxLength: number) => z.array(z.string().min(1).max(maxLength)).max(MAX_FILTER_VALUES);

export const filtersSchema = z
  .object({
    date: dateFilterSchema,
    age: ageFilterSchema.optional(),
    genders: z.array(z.enum([...GENDER_IDS, UNKNOWN])).max(4).optional(),
    cities: freeValues(120).optional(),
    sources: z.array(z.union([z.enum(SOURCE_IDS), formSource])).max(MAX_FILTER_VALUES).optional(),
    stages: z.array(z.enum(STAGE_VALUE_IDS)).max(STAGE_VALUE_IDS.length).optional(),
    campaigns: freeValues(200).optional(),
    tags: freeValues(80).optional(),
    staff: freeValues(80).optional(),
    paymentTypes: z.array(z.enum([...PAYMENT_TYPE_IDS, UNKNOWN])).max(4).optional(),
    occupancies: freeValues(80).optional(),
    nationalities: freeValues(120).optional(),
    visitKinds: z.array(z.enum(VISIT_KIND_IDS)).max(2).optional(),
    visitorTypes: z.array(z.enum([...VISITOR_TYPE_IDS, UNKNOWN])).max(3).optional(),
    crmMatch: z.array(z.enum(CRM_MATCH_IDS)).max(2).optional(),
  })
  .strict();
export type WidgetFilters = z.infer<typeof filtersSchema>;

export const LEAD_ONLY_FILTERS = ["stages", "campaigns", "tags", "staff"] as const;
export const VISIT_ONLY_FILTERS = [
  "paymentTypes",
  "occupancies",
  "nationalities",
  "visitKinds",
  "visitorTypes",
  "crmMatch",
] as const;

// ---------------------------------------------------------------------------
// Which combinations make sense
// ---------------------------------------------------------------------------

/** Dimensions that describe the person, so one guest has exactly one value.
 *  Everything else belongs to a lead, and a guest with two leads can fall in
 *  two groups. */
export const GUEST_DIMENSIONS: readonly Dimension[] = ["age_group", "gender", "city"];

/** The same for visitors. Not age: it is written down per visit, and changes. */
const VISITOR_DIMENSIONS: readonly Dimension[] = ["gender", "city", "source", "crm_match"];

/** Can one counted thing land in more than one bucket of this dimension? */
export function bucketsOverlap(metric: Metric, dim: Dimension): boolean {
  if (dim === "tag") return true;
  if (metric === "visitors" || metric === "repeat_visitors") return !VISITOR_DIMENSIONS.includes(dim);
  return metric === "guests" && !GUEST_DIMENSIONS.includes(dim);
}

/** A ratio or an average: its groups don't add up into a whole. */
export function isRatio(metric: Metric): boolean {
  return metric === "conversion_rate" || metric === "avg_stay";
}

export interface Shape {
  metric: Metric;
  groupBy: Dimension | null;
  splitBy: Dimension | null;
  chart: ChartType;
}

/** Why a metric cannot be broken down by a dimension, or null if it can. */
export function metricDimensionProblem(metric: Metric, dim: Dimension): string | null {
  if (metric === "conversion_rate" && dim === "stage") {
    return "Conversion rate by stage is always 0% or 100% — the stage is what decides it.";
  }
  if (dim === "lost_reason" && (metric === "won" || metric === "conversion_rate")) {
    return "Only lost leads have a lost reason, so none of them are booked.";
  }
  if (metric === "avg_stay" && (dim === "nights" || dim === "visit_kind")) {
    return "The average covers overnight visits only, so grouping it by length or kind of stay says nothing.";
  }
  if (metric === "repeat_visitors" && dim === "visitor_type") {
    return "These are already the repeat visitors — count unique visitors to compare new with repeat.";
  }
  return null;
}

/**
 * Everything wrong with a combination, in words the builder can show. Empty
 * means it is allowed. The schema and the builder both call this, so the
 * screen never offers something the server would refuse.
 */
export function shapeProblems({ metric, groupBy, splitBy, chart }: Shape): string[] {
  const out: string[] = [];
  if (chart === "number") {
    if (groupBy || splitBy) out.push("A single number has nothing to group or split by.");
    return out;
  }
  if (!groupBy) {
    out.push("Choose what to group by.");
    return out;
  }
  if (splitBy) {
    if (!(SPLIT_DIMENSIONS as readonly Dimension[]).includes(splitBy)) out.push("Months, weeks and days can't be used to split.");
    if (splitBy === groupBy) out.push("Split by something different from the grouping.");
  }
  for (const dim of [groupBy, splitBy]) {
    if (!dim) continue;
    const problem = metricDimensionProblem(metric, dim);
    if (problem) out.push(problem);
  }
  if (chart === "line" && groupBy !== "month" && groupBy !== "week") {
    out.push("A line chart needs months or weeks along the bottom.");
  }
  if (chart === "stacked_bar") {
    if (!splitBy) out.push("A stacked bar needs something to split by.");
    else if (isRatio(metric)) out.push("Percentages and averages can't be stacked — use a bar chart.");
    else if (bucketsOverlap(metric, splitBy)) {
      out.push("One record can fall in several of these parts, so stacking would count it twice — use a bar chart.");
    }
  }
  if (chart === "donut") {
    if (splitBy) out.push("A donut can't be split.");
    if (groupBy === "month" || groupBy === "week") out.push("Time reads along an axis, not round a ring — use a line or bar chart.");
    if (isRatio(metric)) out.push("Percentages and averages aren't parts of a whole — use a bar chart.");
    else if (bucketsOverlap(metric, groupBy)) {
      out.push("One record can fall in several of these groups, so they aren't parts of a whole — use a bar chart.");
    }
  }
  return out;
}

export function allowedCharts(metric: Metric, groupBy: Dimension | null, splitBy: Dimension | null): ChartType[] {
  return CHARTS.filter((chart) => shapeProblems({ metric, groupBy, splitBy, chart }).length === 0);
}

/** Anything in a widget that belongs to the other data source. */
function datasetProblems(w: {
  dataset: Dataset;
  metric: Metric;
  groupBy: Dimension | null;
  splitBy: Dimension | null;
  includeNonLeads: boolean;
  excludeLost: boolean;
  includeNoShows: boolean;
  includeUpcoming: boolean;
  filters: WidgetFilters;
}): string[] {
  const out: string[] = [];
  const visits = w.dataset === "visits";
  const of = visits ? "visits" : "leads";
  if (!metricsFor(w.dataset).includes(w.metric)) out.push(`That can't be counted for ${of}.`);
  for (const dim of [w.groupBy, w.splitBy]) {
    if (dim && !dimensionsFor(w.dataset).includes(dim)) out.push(`That grouping isn't available for ${of}.`);
  }
  for (const key of visits ? LEAD_ONLY_FILTERS : VISIT_ONLY_FILTERS) {
    if (w.filters[key]?.length) out.push(`The ${key} filter isn't available for ${of}.`);
  }
  if (visits ? w.includeNonLeads || w.excludeLost : w.includeNoShows || w.includeUpcoming) {
    out.push(`One of the include or leave-out options isn't available for ${of}.`);
  }
  const age = w.filters.age;
  if (!visits && [age?.min, age?.max].some((v) => v != null && v < PLAUSIBLE_AGE_MIN)) {
    out.push(`Lead ages start at ${PLAUSIBLE_AGE_MIN}.`);
  }
  return out;
}

// ---------------------------------------------------------------------------
// The widget
// ---------------------------------------------------------------------------

export const MIN_LIMIT = 3;
export const MAX_LIMIT = 50;
export const DEFAULT_LIMIT = 10;

export const widgetSchema = z
  .object({
    id: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/, "Bad widget id"),
    title: z.string().trim().min(1, "Give the widget a title").max(120),
    /** Absent on a widget saved before visits existed: those count leads. */
    dataset: z.enum(DATASETS).default("leads"),
    metric: z.enum(METRICS),
    groupBy: z.enum(DIMENSIONS).nullable(),
    splitBy: z.enum(SPLIT_DIMENSIONS).nullable(),
    chart: z.enum(CHARTS),
    size: z.enum(WIDGET_SIZES),
    ageBands: ageBreakpointsSchema,
    /** How many groups to name before the rest become "Other". */
    limit: z.number().int().min(MIN_LIMIT).max(MAX_LIMIT),
    includeNonLeads: z.boolean(),
    /** Leads only: Lost / Dead, deleted leads among them, is counted unless
     *  this asks otherwise. See excludesLost. */
    excludeLost: z.boolean().default(false),
    /** Visits only: both are left out unless asked for. */
    includeNoShows: z.boolean().default(false),
    includeUpcoming: z.boolean().default(false),
    filters: filtersSchema,
  })
  .strict()
  .superRefine((w, ctx) => {
    for (const message of [...datasetProblems(w), ...shapeProblems(w)]) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message });
    }
  });
export type Widget = z.infer<typeof widgetSchema>;

export const queryRequestSchema = z
  .object({
    widget: widgetSchema,
    /** Every group by name, nothing folded into "Other" — for the download. */
    full: z.boolean().optional(),
  })
  .strict();

/** Whether a lead widget really leaves Lost / Dead out. A question about lost
 *  reasons, or one whose stage filter names Lost / Dead, is asking for them. */
export function excludesLost(w: Pick<Widget, "excludeLost" | "groupBy" | "splitBy" | "filters">): boolean {
  return (
    w.excludeLost &&
    w.groupBy !== "lost_reason" &&
    w.splitBy !== "lost_reason" &&
    !(w.filters.stages?.includes("lost") ?? false)
  );
}

// ---------------------------------------------------------------------------
// Dashboards
// ---------------------------------------------------------------------------

export const MAX_WIDGETS = 24;
export const MAX_DASHBOARDS = 30;

const dashboardName = z.string().trim().min(1, "Give the dashboard a name").max(80);
const dashboardDescription = z
  .string()
  .trim()
  .max(300)
  .nullable()
  .transform((v) => v || null);

export const widgetListSchema = z
  .array(widgetSchema)
  .max(MAX_WIDGETS, `A dashboard holds at most ${MAX_WIDGETS} widgets`)
  .refine((ws) => new Set(ws.map((w) => w.id)).size === ws.length, "Two widgets share an id");

export const createDashboardSchema = z
  .object({
    name: dashboardName,
    description: dashboardDescription.optional(),
    template: z.enum(["blank", "starter"]).default("blank"),
  })
  .strict();

export const updateDashboardSchema = z
  .object({
    name: dashboardName.optional(),
    description: dashboardDescription.optional(),
    widgets: widgetListSchema.optional(),
    /** The version being edited. Dashboards are shared, so a save made on top
     *  of somebody else's newer one is refused instead of overwriting it. */
    expectedUpdatedAt: z.string().datetime(),
  })
  .strict();

/**
 * Widgets as stored. Anything that no longer parses — written by a newer
 * version, or edited by hand — is counted rather than allowed to take the
 * whole dashboard down.
 */
export function parseStoredWidgets(raw: unknown): { widgets: Widget[]; unreadable: number } {
  if (!Array.isArray(raw)) return { widgets: [], unreadable: 0 };
  const widgets: Widget[] = [];
  let unreadable = 0;
  for (const item of raw) {
    const parsed = widgetSchema.safeParse(item);
    if (parsed.success && !widgets.some((w) => w.id === parsed.data.id)) widgets.push(parsed.data);
    else unreadable++;
  }
  return { widgets, unreadable };
}

export interface DashboardDTO {
  id: string;
  name: string;
  description: string | null;
  widgets: Widget[];
  unreadable: number;
  createdByName: string;
  updatedByName: string | null;
  updatedAt: string;
}
