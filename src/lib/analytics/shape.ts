/**
 * Query rows → the answer on screen: names, order, empty buckets, and the
 * sentences that say how much of the data the answer rests on. Pure.
 */
import { STAGE_IDS } from "@/lib/kanban";
import { ageBands } from "./age-bands";
import {
  fillTimeBuckets,
  istDay,
  monthStart,
  resolveDateRange,
  resolveVisitRange,
  timeBucketLabel,
  WEEKDAY_LABELS,
  weekStartOf,
} from "./date-range";
import { describeFilters, fixedValueLabel, UNKNOWN_LABELS } from "./labels";
import {
  activeFilters,
  countsVisitors,
  coverageFields,
  includesNonLeads,
  usesDimension,
  type CoverageRow,
  type DataRow,
  type FieldId,
} from "./query";
import {
  bucketsOverlap,
  excludesLost,
  isRatio,
  CRM_MATCH_IDS,
  GENDER_IDS,
  minPlausibleAge,
  NIGHT_BANDS,
  OCCUPANCY_IDS,
  OTHER,
  PAYMENT_TYPE_IDS,
  PLAUSIBLE_AGE_MAX,
  UNKNOWN,
  VISIT_KIND_IDS,
  VISITOR_TYPE_IDS,
  type Dimension,
  type Metric,
  type Widget,
} from "./schema";
import { formatCount, type Bucket, type BucketKind, type Cell, type CoverageLine, type Group, type WidgetResult } from "./result";

export type Counts = Pick<DataRow, "records" | "people" | "won" | "repeaters" | "nights" | "stays">;

const ratio = (part: number, whole: number, perCent = false) =>
  whole > 0 ? Math.round((part / whole) * (perCent ? 1000 : 10)) / 10 : null;

export function makeCell(metric: Metric, c: Counts): Cell {
  const values: Record<Metric, () => number | null> = {
    leads: () => c.records,
    guests: () => c.people,
    won: () => c.won,
    conversion_rate: () => ratio(c.won, c.records, true),
    visits: () => c.records,
    visitors: () => c.people,
    guest_nights: () => c.nights,
    // Day visits add no nights, so the nights are all the overnight ones.
    avg_stay: () => ratio(c.nights, c.stays),
    repeat_visitors: () => c.repeaters,
  };
  return { value: values[metric](), records: c.records, people: c.people, won: c.won, stays: c.stays };
}

const EMPTY_COUNTS: Counts = { records: 0, people: 0, won: 0, repeaters: 0, nights: 0, stays: 0 };

/** The stage order of the board, with the retired column where it used to be. */
const STAGE_ORDER: string[] = [STAGE_IDS[0], "contacted", ...STAGE_IDS.slice(1)];

interface Seen extends Counts {
  key: string;
  label: string | null;
  members: number;
}

/** How big a bucket is, for ordering: what is counted, or for a rate or an
 *  average, how many records stand behind it. */
function weight(metric: Metric, s: Seen): number {
  switch (metric) {
    case "guests":
    case "visitors":
      return s.people;
    case "won":
      return s.won;
    case "repeat_visitors":
      return s.repeaters;
    case "guest_nights":
      return s.nights;
    default:
      return s.records;
  }
}

function kindOf(key: string): BucketKind {
  return key === UNKNOWN ? "unknown" : key === OTHER ? "other" : "value";
}

function bucketLabel(dim: Dimension, w: Widget, seen: Pick<Seen, "key" | "label" | "members">): string {
  const { key } = seen;
  if (key === OTHER) return `Other (${formatCount(seen.members)} more)`;
  if (key === UNKNOWN) return UNKNOWN_LABELS[dim];
  if (dim === "age_group") {
    return ageBands(w.ageBands, minPlausibleAge(w.dataset)).find((b) => b.key === key)?.label ?? key;
  }
  if (dim === "month" || dim === "week") return timeBucketLabel(dim, key);
  if (dim === "weekday") return WEEKDAY_LABELS[key] ?? key;
  const fixed = fixedValueLabel(dim, key);
  if (fixed) return fixed;
  if (dim === "staff") return seen.label ?? "Unnamed staff member";
  return seen.label ?? key;
}

/** A short fixed list: every value, or those the filter asked for. */
function chosenOr(ids: readonly string[], chosen: readonly string[] | undefined, present: Set<string>): string[] {
  return ids.filter((id) => present.has(id) || !chosen?.length || chosen.includes(id));
}

/** Keys a dimension always shows, even at zero — a distribution with its empty
 *  bands missing reads as a different distribution. */
function fixedKeys(dim: Dimension, w: Widget, present: Set<string>, now: Date): string[] | null {
  switch (dim) {
    case "age_group": {
      const youngest = minPlausibleAge(w.dataset);
      const min = w.filters.age?.min ?? youngest;
      const max = w.filters.age?.max ?? PLAUSIBLE_AGE_MAX;
      return ageBands(w.ageBands, youngest)
        .filter((b) => present.has(b.key) || (b.max >= min && b.min <= max))
        .map((b) => b.key);
    }
    case "gender": {
      const chosen = w.filters.genders;
      return GENDER_IDS.filter((g) => present.has(g) || !chosen?.length || chosen.includes(g));
    }
    case "stage": {
      const chosen: readonly string[] = w.filters.stages ?? [];
      return STAGE_ORDER.filter((s) => {
        if (present.has(s)) return true;
        if (present.has(OTHER) || s === "contacted") return false;
        if (s === "non_leads" && !includesNonLeads(w)) return false;
        if (s === "lost" && excludesLost(w)) return false;
        return !chosen.length || chosen.includes(s);
      });
    }
    case "weekday":
      return ["1", "2", "3", "4", "5", "6", "7"];
    case "month":
    case "week":
      return fillTimeBuckets(
        dim,
        [...present].filter((k) => k !== OTHER),
        w.dataset === "visits" ? resolveVisitRange(w, now) : resolveDateRange(w.filters.date, now),
        now,
      );
    case "payment_type":
      return chosenOr(PAYMENT_TYPE_IDS, w.filters.paymentTypes, present);
    case "visit_kind":
      return chosenOr(VISIT_KIND_IDS, w.filters.visitKinds, present);
    case "visitor_type":
      return chosenOr(VISITOR_TYPE_IDS, w.filters.visitorTypes, present);
    case "crm_match":
      return chosenOr(CRM_MATCH_IDS, w.filters.crmMatch, present);
    case "occupancy":
      // The usual four in order; anything else the sheet says follows them.
      return OCCUPANCY_IDS.filter((id) => present.has(id));
    case "nights": {
      const keys = NIGHT_BANDS.map((b) => b.key);
      // Empty bands between the shortest and longest stay are real zeros.
      const seen = keys.map((k, i) => (present.has(k) ? i : -1)).filter((i) => i >= 0);
      return keys.slice(Math.min(...seen, keys.length), Math.max(...seen, -1) + 1);
    }
    default:
      return null;
  }
}

/**
 * Buckets in the order they are drawn. Ordered things (bands, stages, months)
 * keep their order; everything else is biggest first. "Other" and then the
 * unknowns always come last.
 */
function orderBuckets(dim: Dimension, w: Widget, seen: Seen[], zeroFill: boolean, now: Date): Bucket[] {
  const byKey = new Map(seen.map((s) => [s.key, s]));
  const present = new Set(byKey.keys());
  const named = new Set([...present].filter((k) => k !== UNKNOWN && k !== OTHER));
  const fixed = fixedKeys(dim, w, present.has(OTHER) ? new Set([...named, OTHER]) : named, now);

  let keys: string[];
  if (fixed) {
    keys = zeroFill ? fixed : fixed.filter((k) => present.has(k));
    // Anything the fixed list doesn't know about is still shown.
    keys = [...keys, ...[...named].filter((k) => !keys.includes(k))];
  } else {
    keys = seen
      .filter((s) => named.has(s.key))
      .sort((a, b) => weight(w.metric, b) - weight(w.metric, a) || b.records - a.records || a.key.localeCompare(b.key))
      .map((s) => s.key);
  }
  if (present.has(OTHER)) keys.push(OTHER);
  if (present.has(UNKNOWN)) keys.push(UNKNOWN);

  return keys.map((key) => ({
    key,
    kind: kindOf(key),
    label: bucketLabel(dim, w, byKey.get(key) ?? { key, label: null, members: 0 }),
  }));
}

// ---------------------------------------------------------------------------
// Coverage
// ---------------------------------------------------------------------------

const COVERAGE_PHRASES: Record<FieldId, { lead: string; without: string }> = {
  arrival_date: { lead: "Arrival date known for", without: "no arrival date" },
  age: { lead: "Age known for", without: "no known age" },
  gender: { lead: "Gender known for", without: "no known gender" },
  city: { lead: "City known for", without: "no known city" },
  source: { lead: "Lead source recorded for", without: "no source" },
  stage: { lead: "Stage recorded for", without: "no stage" },
  campaign: { lead: "Campaign recorded for", without: "no campaign" },
  tag: { lead: "At least one tag on", without: "no tags" },
  staff: { lead: "A staff member assigned on", without: "nobody assigned" },
  lost_reason: { lead: "Lost reason recorded for", without: "no reason" },
  payment_type: { lead: "Payment type known for", without: "no known payment type" },
  occupancy: { lead: "Occupancy stated for", without: "no stated occupancy" },
  nationality: { lead: "Nationality known for", without: "no known nationality" },
  nights: { lead: "Number of nights known for", without: "an unknown number of nights" },
  visit_kind: { lead: "Day or overnight recorded for", without: "neither recorded" },
  visitor_type: { lead: "New or repeat known for", without: "no arrival date" },
  crm_match: { lead: "Matched to a CRM guest:", without: "no match" },
};

/** Facts about a visitor that only a matched CRM record can supply. */
const FROM_CRM: readonly FieldId[] = ["gender", "city", "source"];

type Noun = "lead" | "guest" | "lost lead" | "lost guest" | "visit" | "visitor" | "overnight visit";

export function plural(n: number, noun: Noun): string {
  return `${formatCount(n)} ${noun}${n === 1 ? "" : "s"}`;
}

function coverageNoun(w: Widget, field: FieldId): Noun {
  if (w.dataset === "visits") {
    if (countsVisitors(w)) return "visitor";
    return field === "nights" && w.metric === "avg_stay" ? "overnight visit" : "visit";
  }
  const unit = w.metric === "guests" ? "guest" : "lead";
  return usesDimension(w, "lost_reason") ? `lost ${unit}` : unit;
}

export function coverageLines(w: Widget, row: CoverageRow): CoverageLine[] {
  const filters = activeFilters(w);

  return coverageFields(w).map((field) => {
    const total = row[`${field}_total`] ?? 0;
    const known = row[`${field}_known`] ?? 0;
    const missing = total - known;
    const phrase = COVERAGE_PHRASES[field];
    const visits = w.dataset === "visits";
    const lead = visits && field === "source" ? "A CRM lead found for" : phrase.lead;
    let text = `${lead} ${formatCount(known)} of ${plural(total, coverageNoun(w, field))}`;

    const implausible = field === "age" ? (row.age_implausible ?? 0) : 0;
    if (implausible > 0) {
      text += visits
        ? ` · ${formatCount(implausible)} with an impossible age on the guest list (under ${minPlausibleAge("visits")} or over ${PLAUSIBLE_AGE_MAX}) counted as unknown`
        : ` · ${formatCount(implausible)} with an impossible age on the guest card (under ${minPlausibleAge("leads")} or over ${PLAUSIBLE_AGE_MAX}) counted as unknown`;
    }
    if (visits && FROM_CRM.includes(field)) text += " (only a visit matched to a CRM guest can have it)";
    const filter = filters.find((f) => f.field === field);
    // For the match itself, "known" is one of the two answers, not coverage.
    if (filter && missing > 0 && field !== "crm_match") {
      text += filter.keepsUnknown
        ? ` · the filter keeps the ${formatCount(missing)} with ${phrase.without}`
        : ` · the filter leaves out the ${formatCount(missing)} with ${phrase.without}`;
    }
    return { field, known, total, text };
  });
}

// ---------------------------------------------------------------------------
// Notes
// ---------------------------------------------------------------------------

function leadNotes(w: Widget, coverage: CoverageRow, overlapping: boolean): string[] {
  const notes: string[] = [];
  const unit = w.metric === "guests" ? "guest" : "lead";

  if (overlapping) {
    notes.push(
      usesDimension(w, "tag")
        ? `A ${unit} with several tags is counted under each, so the groups add up to more than the total.`
        : "A guest with leads in more than one group is counted once in each, so the groups can add up to more than the total.",
    );
  }
  if (w.metric === "won" || w.metric === "conversion_rate") {
    notes.push(
      "“Booked or converted” means the lead is in Booking Confirmed or Converted today; a booking since moved elsewhere is not counted.",
    );
  }
  if (usesDimension(w, "stage")) {
    notes.push(
      excludesLost(w)
        ? "Stage is where each lead stands today."
        : "Stage is where each lead stands today. Deleted leads count as Lost / Dead, unless deleted from Staff or Non-Leads.",
    );
  }
  if (w.metric === "conversion_rate" && (usesDimension(w, "month") || usesDimension(w, "week"))) {
    notes.push("Recent leads have had less time to book, so the latest periods usually look lower.");
  }
  if (usesDimension(w, "age_group") || coverageFields(w).includes("age")) {
    notes.push(
      "Age is today's age, from the date of birth on the guest record (sometimes estimated from an age typed on an enquiry form), or failing that the age stated on a pre-arrival form. Health records are not read.",
    );
  }
  if (usesDimension(w, "lost_reason")) {
    notes.push("Only Lost / Dead leads are counted here, deleted leads among them.");
  }
  const lost = coverage.lost_left_out ?? 0;
  if (excludesLost(w) && lost > 0) {
    notes.push(`Not counted: ${formatCount(lost)} in Lost / Dead, deleted leads among them.`);
  }
  const nonLeads = coverage.non_leads ?? 0;
  if (!includesNonLeads(w) && nonLeads > 0) {
    notes.push(`Not counted: ${formatCount(nonLeads)} in the Non-Leads column (spam, vendors, wrong numbers).`);
  }
  return notes;
}

/** What a visit widget left out. Shown with the chart, not tucked away: these
 *  are rows somebody would otherwise assume were counted. */
export function visitExclusions(coverage: CoverageRow): string[] {
  const out: string[] = [];
  const add = (n: number, one: string, many: string) => {
    if (n > 0) out.push(`${formatCount(n)} ${n === 1 ? one : many}`);
  };
  add(coverage.no_shows ?? 0, "who didn't arrive", "who didn't arrive");
  add(coverage.upcoming ?? 0, "upcoming arrival (after today)", "upcoming arrivals (after today)");
  add(coverage.undated ?? 0, "visit with no arrival date, which the date range can't place", "visits with no arrival date, which the date range can't place");
  return out;
}

function visitNotes(w: Widget, coverage: CoverageRow, overlapping: boolean): string[] {
  const notes: string[] = [
    "From the front office's guest list, one row per person per visit. Stays booked on the Rooms page are not added to it.",
  ];
  if (overlapping) {
    notes.push(
      "A visitor with visits in more than one group is counted once in each, so the groups can add up to more than the total.",
    );
  }
  if (countsVisitors(w)) {
    notes.push("Visitors are told apart by CRM guest, else phone number, else name.");
  }
  const shared = coverage.shared_contact ?? 0;
  if (countsVisitors(w) && shared > 0) {
    notes.push(
      `${plural(shared, "visit")} ${shared === 1 ? "shares" : "share"} a guest record, phone or name with another arriving the same day (usually companions listed under one number), so they count as one visitor.`,
    );
  }
  if (w.metric === "repeat_visitors") {
    notes.push(
      "A repeat visitor has arrived on two or more different dates anywhere in the guest list, not only within this widget's dates and filters.",
    );
  }
  if (usesDimension(w, "visitor_type") || w.filters.visitorTypes?.length) {
    notes.push(
      "“Repeat” means the same visitor had arrived on an earlier date in the guest list. Visits from before the list began aren't known, so early ones look new.",
    );
  }
  if (w.metric === "avg_stay") notes.push("The average covers overnight visits with a known number of nights.");
  if (coverageFields(w).includes("age")) notes.push("Age is the age written on the guest list for that visit.");
  if (coverageFields(w).some((f) => FROM_CRM.includes(f))) {
    notes.push("Gender, city and lead source come from the CRM guest a visit is matched to.");
  }
  if (usesDimension(w, "source") || w.filters.sources?.length) {
    notes.push(
      "Lead source is that of the guest's earliest lead on record, which may have been created after the visit.",
    );
  }
  return notes;
}

function notesFor(w: Widget, coverage: CoverageRow, overlapping: boolean): string[] {
  const notes = w.dataset === "visits" ? visitNotes(w, coverage, overlapping) : leadNotes(w, coverage, overlapping);
  if (usesDimension(w, "age_group") && (w.filters.age?.min != null || w.filters.age?.max != null)) {
    notes.push("Bands at the edge of the age filter only include the ages inside it.");
  }
  return notes;
}

// ---------------------------------------------------------------------------
// The result
// ---------------------------------------------------------------------------

function seenFrom(rows: DataRow[], side: "g" | "s"): Seen[] {
  return rows.map((r) => ({
    ...r,
    key: (side === "g" ? r.gk : r.sk) as string,
    label: side === "g" ? r.g_label : r.s_label,
    members: side === "g" ? r.g_members : r.s_members,
  }));
}

function unfinishedPeriod(w: Widget, groups: readonly Bucket[], now: Date): string | null {
  const dim = w.groupBy;
  if (dim !== "month" && dim !== "week") return null;
  const today = istDay(now);
  const current = dim === "month" ? monthStart(today) : weekStartOf(today);
  if (!groups.some((g) => g.key === current)) return null;
  return `${dim === "month" ? timeBucketLabel(dim, current) : "This week"} is still in progress.`;
}

/** Under this many records, one more or fewer moves a percentage by ten points
 *  or more. */
export const SMALL_BASE = 10;

function smallBaseWarning(metric: Metric, groups: readonly Group[]): string | null {
  if (!isRatio(metric)) return null;
  const rate = metric === "conversion_rate";
  const cells = groups.flatMap((g) => (g.values.length ? g.values : [g.total]));
  const small = cells.filter((c) => {
    const base = rate ? c.records : c.stays;
    return base > 0 && base < SMALL_BASE;
  }).length;
  if (!small) return null;
  const figure = rate ? "percentage" : "average";
  const of = rate ? "leads" : "overnight visits";
  return small === 1
    ? `One ${figure} here rests on fewer than ${SMALL_BASE} ${of} — check its count before relying on it.`
    : `${formatCount(small)} of the ${figure}s here rest on fewer than ${SMALL_BASE} ${of} — check the counts before relying on them.`;
}

const UNITS: Record<Metric, WidgetResult["unit"]> = {
  leads: "leads",
  guests: "guests",
  won: "leads",
  conversion_rate: "leads",
  visits: "visits",
  visitors: "visitors",
  guest_nights: "nights",
  avg_stay: "nights",
  repeat_visitors: "visitors",
};

export function shapeResult(w: Widget, rows: DataRow[], coverage: CoverageRow, now: Date): WidgetResult {
  const grand = rows.find((r) => r.g_all === 1 && r.s_all === 1);
  const total = makeCell(w.metric, grand ?? EMPTY_COUNTS);
  const hasData = total.records > 0;

  const groupRows = hasData ? rows.filter((r) => r.g_all === 0 && r.s_all === 1) : [];
  const seriesRows = hasData ? rows.filter((r) => r.g_all === 1 && r.s_all === 0) : [];
  const cellRows = rows.filter((r) => r.g_all === 0 && r.s_all === 0);

  const seriesAt = new Map(seriesRows.map((r) => [r.sk, r]));
  const series = w.splitBy
    ? orderBuckets(w.splitBy, w, seenFrom(seriesRows, "s"), false, now).map((b) => ({
        ...b,
        total: makeCell(w.metric, seriesAt.get(b.key) ?? EMPTY_COUNTS),
      }))
    : [];
  const groupBuckets =
    w.groupBy && hasData ? orderBuckets(w.groupBy, w, seenFrom(groupRows, "g"), true, now) : [];

  const cellAt = new Map(cellRows.map((r) => [JSON.stringify([r.gk, r.sk]), r]));
  const groupAt = new Map(groupRows.map((r) => [r.gk, r]));
  const groups: Group[] = groupBuckets.map((b) => ({
    ...b,
    total: makeCell(w.metric, groupAt.get(b.key) ?? EMPTY_COUNTS),
    values: series.map((s) => makeCell(w.metric, cellAt.get(JSON.stringify([b.key, s.key])) ?? EMPTY_COUNTS)),
  }));

  const overlapping =
    (w.groupBy != null && bucketsOverlap(w.metric, w.groupBy)) ||
    (w.splitBy != null && bucketsOverlap(w.metric, w.splitBy));

  return {
    metric: w.metric,
    format: w.metric === "conversion_rate" ? "percent" : w.metric === "avg_stay" ? "nights" : "count",
    unit: UNITS[w.metric],
    groupBy: w.groupBy,
    splitBy: w.splitBy,
    groups,
    series,
    total,
    overlapping,
    coverage: coverageLines(w, coverage),
    notes: notesFor(w, coverage, overlapping),
    rangeLabel: (w.dataset === "visits" ? resolveVisitRange(w, now) : resolveDateRange(w.filters.date, now)).label,
    filterSummary: describeFilters(w),
    excluded: w.dataset === "visits" ? visitExclusions(coverage) : [],
    caveats: [unfinishedPeriod(w, groupBuckets, now), smallBaseWarning(w.metric, groups)].filter(
      (c): c is string => c != null,
    ),
  };
}
