/** What each id is called on screen. Client-safe. */
import type { EnquiryStage } from "@prisma/client";
import { stageLabel } from "@/lib/kanban";
import { formatTag } from "@/lib/lead-tags";
import { NATIONALITIES } from "./normalize";
import {
  excludesLost,
  NIGHT_BANDS,
  UNKNOWN,
  type ChartType,
  type Dataset,
  type Dimension,
  type Metric,
  type Widget,
  type WidgetSize,
} from "./schema";
import { formIdOfKey, leadSourceName } from "@/lib/lead-source";

export const DATASET_LABELS: Record<Dataset, string> = {
  leads: "Leads (sales pipeline)",
  visits: "Visits (guest list history)",
};

export const METRIC_LABELS: Record<Metric, string> = {
  leads: "Leads received",
  guests: "Distinct guests",
  won: "Leads booked or converted",
  conversion_rate: "Conversion rate",
  visits: "Visits",
  visitors: "Unique visitors",
  guest_nights: "Guest-nights",
  avg_stay: "Average length of stay (nights)",
  repeat_visitors: "Repeat visitors",
};

export const METRIC_HELP: Record<Metric, string> = {
  leads: "Every lead created in the date range, Lost / Dead and deleted ones among them.",
  guests: "People, not leads: a guest with three leads counts once.",
  won: "Leads that are in Booking Confirmed or Converted today.",
  conversion_rate: "The share of leads that are in Booking Confirmed or Converted today.",
  visits: "One person's one visit. A couple coming together is two visits.",
  visitors: "People, told apart by CRM guest, else phone number, else name.",
  guest_nights: "Nights added up over all visits: two people for three nights is six.",
  avg_stay: "Average nights of overnight visits. Day visits are not counted.",
  repeat_visitors: "People who have arrived on two or more different dates, ever.",
};

export const DIMENSION_LABELS: Record<Dimension, string> = {
  age_group: "Age group",
  gender: "Gender",
  city: "City",
  source: "Lead source",
  stage: "Current stage",
  campaign: "Campaign",
  tag: "Tag",
  staff: "Assigned staff member",
  month: "Month received",
  week: "Week received",
  weekday: "Day of week received",
  lost_reason: "Lost reason",
  payment_type: "Payment type",
  occupancy: "Occupancy",
  nationality: "Nationality",
  nights: "Length of stay",
  visit_kind: "Day visit or overnight",
  visitor_type: "New or repeat visitor",
  crm_match: "Matched to a CRM guest",
};

/** The same ids can mean something slightly different for visits. */
const VISIT_DIMENSION_LABELS: Partial<Record<Dimension, string>> = {
  month: "Arrival month",
  week: "Arrival week",
  weekday: "Arrival day of week",
  age_group: "Age group at visit",
  gender: "Gender (CRM guest)",
  city: "City (CRM guest)",
  source: "First lead source (CRM guest)",
};

export function dimensionLabel(dim: Dimension, dataset: Dataset): string {
  return (dataset === "visits" && VISIT_DIMENSION_LABELS[dim]) || DIMENSION_LABELS[dim];
}

export const CHART_LABELS: Record<ChartType, string> = {
  bar: "Bar",
  horizontal_bar: "Horizontal bar",
  stacked_bar: "Stacked bar",
  line: "Line over time",
  donut: "Donut",
  table: "Table",
  number: "Single number",
};

export const SIZE_LABELS: Record<WidgetSize, string> = {
  small: "Small (a third)",
  medium: "Medium (half)",
  wide: "Wide (two thirds)",
  full: "Full width",
};

export const SOURCE_NAMES: Record<string, string> = {
  website_form: "Website form",
  whatsapp: "WhatsApp",
  instagram: "Instagram",
  facebook: "Facebook",
  referral: "Referral",
  walk_in: "Walk-in",
  phone: "Phone",
  email: "Email",
  pre_arrival: "Pre-arrival",
  complimentary: "Complimentary DC Form",
  add_on: "Add-on",
  google_search: "Google Search",
  other: "Other source",
};

export const GENDER_NAMES: Record<string, string> = { female: "Female", male: "Male", other: "Other gender" };

export const UNKNOWN_LABELS: Record<Dimension, string> = {
  age_group: "Age unknown",
  gender: "Gender unknown",
  city: "City unknown",
  source: "Source unknown",
  stage: "Stage unknown",
  campaign: "No campaign",
  tag: "No tags",
  staff: "Unassigned",
  month: "No date",
  week: "No date",
  weekday: "No date",
  lost_reason: "No reason recorded",
  payment_type: "Payment type unknown",
  occupancy: "Occupancy not stated",
  nationality: "Nationality unknown",
  nights: "Length unknown",
  visit_kind: "Kind unknown",
  visitor_type: "No arrival date",
  crm_match: "Match unknown",
};

const VISIT_VALUE_LABELS: Partial<Record<Dimension, Record<string, string>>> = {
  payment_type: { paid: "Paid", complimentary: "Complimentary", gift_voucher: "Gift voucher" },
  occupancy: { single: "Single", double: "Double", triple: "Triple", day_tour: "Day tour" },
  visit_kind: { overnight: "Overnight", day: "Day visit" },
  visitor_type: { new: "New (first visit)", repeat: "Repeat (has been before)" },
  crm_match: { matched: "Matched", unmatched: "Not matched" },
  nights: Object.fromEntries(NIGHT_BANDS.map((b) => [b.key, b.label])),
  nationality: Object.fromEntries(NATIONALITIES.map((n) => [n.key, n.label])),
};

/** The label for a value whose name follows from its id alone. Null when the
 *  name has to come from the data (a city, a staff member). */
export function fixedValueLabel(dim: Dimension, key: string): string | null {
  if (key === UNKNOWN) return UNKNOWN_LABELS[dim];
  if (dim === "source") {
    // As a group, "website_form" is only the website leads with no form on record.
    if (key === "website_form") return "Website (other)";
    return formIdOfKey(key) ? leadSourceName(key) : (SOURCE_NAMES[key] ?? key);
  }
  if (dim === "gender") return GENDER_NAMES[key] ?? key;
  if (dim === "stage") return stageLabel(key as EnquiryStage);
  if (dim === "tag") return formatTag(key).label;
  return VISIT_VALUE_LABELS[dim]?.[key] ?? null;
}

/**
 * The filters in words, shown with every answer and in every download so a
 * narrowed number is never mistaken for the whole. The date range is shown
 * separately. Staff are counted, not named: a filter stores ids only.
 */
export function describeFilters(w: Widget): string[] {
  const { filters } = w;
  const out: string[] = [];
  const age = filters.age;
  if (age && (age.min != null || age.max != null)) {
    const span =
      age.min != null && age.max != null ? `${age.min}–${age.max}` : age.min != null ? `${age.min} and over` : `up to ${age.max}`;
    out.push(`Age ${span}${age.includeUnknown ? " or unknown" : ""}`);
  }
  const list = (name: string, values: readonly string[] | undefined, dim: Dimension, label?: (v: string) => string) => {
    if (!values?.length) return;
    const words = values.map((v) => (v === UNKNOWN ? UNKNOWN_LABELS[dim] : (fixedValueLabel(dim, v) ?? label?.(v) ?? v)));
    out.push(`${name}: ${words.join(", ")}`);
  };
  list("Gender", filters.genders, "gender");
  list("City", filters.cities, "city", titleCase);
  // As a filter, "website_form" takes in every form.
  if (filters.sources?.length) {
    const names = filters.sources.map((v) => (v === "website_form" ? "Website (all forms)" : fixedValueLabel("source", v)));
    out.push(`Source: ${names.join(", ")}`);
  }
  list("Stage", filters.stages, "stage");
  list("Campaign", filters.campaigns, "campaign");
  list("Tag", filters.tags, "tag");
  if (filters.staff?.length) {
    const people = filters.staff.filter((s) => s !== UNKNOWN).length;
    const parts = [
      ...(people ? [`${people} selected staff member${people === 1 ? "" : "s"}`] : []),
      ...(filters.staff.includes(UNKNOWN) ? [UNKNOWN_LABELS.staff] : []),
    ];
    out.push(`Assigned to: ${parts.join(" or ")}`);
  }
  list("Payment", filters.paymentTypes, "payment_type");
  list("Occupancy", filters.occupancies, "occupancy");
  list("Nationality", filters.nationalities, "nationality", titleCase);
  list("Kind", filters.visitKinds, "visit_kind");
  list("Visitor", filters.visitorTypes, "visitor_type");
  list("CRM match", filters.crmMatch, "crm_match");
  if (w.includeNonLeads) out.push("Non-Leads counted too");
  if (excludesLost(w)) out.push("Lost / Dead left out");
  if (w.includeNoShows) out.push("People who didn't arrive counted too");
  if (w.includeUpcoming) out.push("Upcoming arrivals counted too");
  return out;
}

/** City filter keys are lower case; this is only how they are read back. */
function titleCase(value: string): string {
  return value.replace(/(^|[ -])(\p{L})/gu, (_, gap: string, letter: string) => gap + letter.toUpperCase());
}
