/** Ready-made widgets: the starter dashboard, and a blank to build from. */
import { DEFAULT_AGE_BREAKPOINTS, DEFAULT_LIMIT, type Dataset, type Widget } from "./schema";

export function newWidgetId(): string {
  return `w_${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36)}`;
}

export function blankWidget(id: string = newWidgetId(), dataset: Dataset = "leads"): Widget {
  return {
    id,
    title: "",
    dataset,
    metric: dataset === "visits" ? "visits" : "leads",
    groupBy: "age_group",
    splitBy: null,
    chart: "bar",
    size: "medium",
    ageBands: [...DEFAULT_AGE_BREAKPOINTS],
    limit: DEFAULT_LIMIT,
    includeNonLeads: false,
    excludeLost: false,
    includeNoShows: false,
    includeUpcoming: false,
    filters: { date: { preset: "last_12_months" } },
  };
}

function starter(id: string, over: Partial<Widget> & Pick<Widget, "title">): Widget {
  return { ...blankWidget(id, over.dataset), ...over };
}

export const STARTER_NAME = "Who is enquiring";
export const STARTER_DESCRIPTION = "Incoming leads by age, source and place, and who has come to stay.";

export function starterWidgets(): Widget[] {
  return [
    starter("starter_total", {
      title: "Leads in the last 30 days",
      groupBy: null,
      chart: "number",
      size: "small",
      filters: { date: { preset: "last_30_days" } },
    }),
    starter("starter_guests", {
      title: "Distinct guests, last 12 months",
      metric: "guests",
      groupBy: null,
      chart: "number",
      size: "small",
    }),
    starter("starter_conversion", {
      title: "Booked or converted, last 12 months",
      metric: "conversion_rate",
      groupBy: null,
      chart: "number",
      size: "small",
    }),
    starter("starter_age", { title: "Incoming leads by age group", chart: "bar" }),
    starter("starter_age_conversion", {
      title: "Conversion rate by age group",
      metric: "conversion_rate",
      chart: "bar",
    }),
    starter("starter_age_source", {
      title: "Where each age group comes from",
      splitBy: "source",
      chart: "stacked_bar",
      size: "full",
    }),
    starter("starter_month", { title: "Leads per month", groupBy: "month", chart: "line", size: "wide" }),
    starter("starter_gender", { title: "Leads by gender", groupBy: "gender", chart: "donut", size: "small" }),
    starter("starter_source", { title: "Leads by source", groupBy: "source", chart: "horizontal_bar" }),
    starter("starter_city", { title: "Top cities", groupBy: "city", chart: "horizontal_bar" }),
    starter("starter_stage", {
      title: "Where these leads stand today",
      groupBy: "stage",
      chart: "horizontal_bar",
      size: "full",
    }),
    starter("starter_visits_month", {
      title: "Visits by month and payment type",
      dataset: "visits",
      metric: "visits",
      groupBy: "month",
      splitBy: "payment_type",
      chart: "stacked_bar",
      size: "full",
    }),
    starter("starter_visit_age", {
      title: "Visitor age groups",
      dataset: "visits",
      metric: "visits",
      filters: { date: { preset: "all" } },
    }),
    starter("starter_visit_type", {
      title: "New and repeat visits",
      dataset: "visits",
      metric: "visits",
      groupBy: "visitor_type",
      chart: "donut",
      filters: { date: { preset: "all" } },
    }),
    starter("starter_nights_month", {
      title: "Guest-nights by month",
      dataset: "visits",
      metric: "guest_nights",
      groupBy: "month",
      chart: "bar",
      size: "full",
    }),
  ];
}
