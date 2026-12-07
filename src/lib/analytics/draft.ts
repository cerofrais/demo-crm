/**
 * The builder's rules: keep a half-built widget valid as choices change, and
 * name it from what it asks. Client-safe.
 */
import { dimensionLabel, METRIC_LABELS } from "./labels";
import {
  allowedCharts,
  DEFAULT_LIMIT,
  dimensionsFor,
  LEAD_ONLY_FILTERS,
  metricDimensionProblem,
  metricsFor,
  minPlausibleAge,
  VISIT_ONLY_FILTERS,
  type ChartType,
  type Dataset,
  type Widget,
  type WidgetFilters,
} from "./schema";

/**
 * Move a draft to the other data source: keep what means the same there
 * (dates, age, gender, city, source, and a grouping both have) and drop the
 * rest.
 */
export function switchDataset(w: Widget, dataset: Dataset): Widget {
  if (w.dataset === dataset) return w;
  const filters: WidgetFilters = { ...w.filters };
  for (const key of dataset === "visits" ? LEAD_ONLY_FILTERS : VISIT_ONLY_FILTERS) delete filters[key];
  const age = filters.age;
  const youngest = minPlausibleAge(dataset);
  if (age?.min != null && age.min < youngest) filters.age = { ...age, min: youngest };
  if (age?.max != null && age.max < youngest) filters.age = { ...filters.age!, max: youngest };
  // A city picked from the lead list may be spelled differently on visits.
  delete filters.cities;

  const keeps = (d: Widget["groupBy"]) => d != null && dimensionsFor(dataset).includes(d);
  return reconcile({
    ...w,
    dataset,
    metric: metricsFor(dataset)[0],
    groupBy: w.groupBy == null ? null : keeps(w.groupBy) ? w.groupBy : "age_group",
    splitBy: keeps(w.splitBy) ? w.splitBy : null,
    includeNonLeads: false,
    excludeLost: false,
    includeNoShows: false,
    includeUpcoming: false,
    filters,
  });
}

/**
 * After the metric, grouping or split changes, drop whatever no longer fits and
 * pick a chart that does, so the builder is never left showing an error the
 * person didn't cause. Their chart choice is kept whenever it still works.
 */
export function reconcile(w: Widget): Widget {
  if (!w.groupBy) return { ...w, splitBy: null, chart: "number" };
  let { groupBy, splitBy } = w as { groupBy: NonNullable<Widget["groupBy"]>; splitBy: Widget["splitBy"] };
  if (metricDimensionProblem(w.metric, groupBy)) groupBy = "age_group";
  if (splitBy && (splitBy === groupBy || metricDimensionProblem(w.metric, splitBy))) splitBy = null;

  const allowed = allowedCharts(w.metric, groupBy, splitBy);
  const time = groupBy === "month" || groupBy === "week";
  const preferred: ChartType[] = time ? ["line", "bar", "table"] : splitBy ? ["stacked_bar", "bar", "table"] : ["bar", "table"];
  const keep = w.chart !== "number" && allowed.includes(w.chart);
  const chart = keep ? w.chart : (preferred.find((c) => allowed.includes(c)) ?? "table");
  return { ...w, groupBy, splitBy, chart };
}

export function suggestTitle(w: Widget): string {
  const name = (d: NonNullable<Widget["groupBy"]>) => dimensionLabel(d, w.dataset).toLowerCase().replace("crm", "CRM");
  let title = METRIC_LABELS[w.metric];
  if (w.groupBy) title += ` by ${name(w.groupBy)}`;
  if (w.splitBy) title += ` and ${name(w.splitBy)}`;
  return title;
}

/** Empty lists and a blank age range are "no filter"; keep them out of what is
 *  saved so the stored widget says only what it means. */
export function pruneFilters(filters: WidgetFilters): WidgetFilters {
  const out: Record<string, unknown> = { date: filters.date };
  if (filters.date.preset !== "custom") out.date = { preset: filters.date.preset };
  if (filters.age && (filters.age.min != null || filters.age.max != null)) out.age = filters.age;
  const lists = ["genders", "cities", "sources", ...LEAD_ONLY_FILTERS, ...VISIT_ONLY_FILTERS] as const;
  for (const key of lists) {
    if (filters[key]?.length) out[key] = filters[key];
  }
  return out as WidgetFilters;
}

/** The widget as it would be saved, from the builder's draft. */
export function finishDraft(draft: Widget): Widget {
  return {
    ...draft,
    title: draft.title.trim() || suggestTitle(draft),
    limit: Number.isInteger(draft.limit) ? draft.limit : DEFAULT_LIMIT,
    filters: pruneFilters(draft.filters),
  };
}
