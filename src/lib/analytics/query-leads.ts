/**
 * A lead widget → SQL. Server only.
 *
 * What is counted:
 *  • a LEAD is an Enquiry that is not soft-deleted, on a guest that is not
 *    soft-deleted;
 *  • a DELETED lead is counted too, as Lost / Dead — most dead leads are
 *    deleted automatically — unless it was deleted from Staff or Non-Leads,
 *    where it stays (the Reports matrix's rule, lib/source-matrix.ts). A card
 *    folded into another by a merge is not a second lead and is never counted;
 *  • Lost / Dead is left out when the widget asks (excludesLost);
 *  • the Non-Leads column is left out unless the widget asks for it, by the
 *    switch or by naming it in the stage filter — it holds spam, vendors and
 *    wrong numbers, and lib/kanban.ts is explicit that they were never leads;
 *  • the Staff column stays in: parked, but still a real enquiry;
 *  • "booked or converted" is the lead's CURRENT stage, as on the Dashboard.
 *
 * Only non-health columns are read. HealthProfile and ClinicalForm are never
 * joined.
 */
import { Prisma } from "@prisma/client";
import { SECONDS_PER_YEAR } from "./age-bands";
import { IST_OFFSET_MINUTES, resolveDateRange } from "./date-range";
import { NOT_A_CITY_PATTERN, normalizeValue } from "./normalize";
import {
  ageRangeFilter,
  bandSql,
  cleanTextSql,
  coverageColumns,
  dimensionField,
  FIELD_IDS,
  flagColumn,
  foldLimit,
  genderSql,
  groupedQuery,
  keyOrUnknown,
  listFilter,
  NO_DIMENSION,
  NO_LABEL,
  passes,
  timeBucketSql,
  usesDimension,
  type ActiveFilter,
  type DimensionSql,
  type FieldId,
} from "./query-shared";
import { excludesLost, PLAUSIBLE_AGE_MAX, PLAUSIBLE_AGE_MIN, type Dimension, type Widget } from "./schema";
import { sourceInSql, sourceKeySql } from "./source-sql";
import { PARKED_STAGES } from "../source-matrix";

/** The stages counted as won — the Dashboard's own pair. */
export const WON_STAGES = ["booking_confirmed", "converted"] as const;

/** SQL for "this lead has a value for this field". Constants only. */
const KNOWN_SQL: Partial<Record<FieldId, string>> = {
  age: "age IS NOT NULL",
  gender: "gender_key IS NOT NULL",
  city: "city_key IS NOT NULL",
  source: "TRUE",
  stage: "TRUE",
  campaign: "campaign_key IS NOT NULL",
  tag: "cardinality(tags) > 0",
  staff: "staff_key IS NOT NULL",
  lost_reason: "lost_key IS NOT NULL",
};

const BASE_FLAGS = ["pass_lead"] as const;

/** A live lead on a live guest, or a deleted one that wasn't merged away. */
const COUNTABLE_SQL = Prisma.raw(`(
  (e."deletedAt" IS NULL AND g."deletedAt" IS NULL)
  OR (e."deletedAt" IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM "LeadMerge" m WHERE m."sourceEnquiryId" = e.id AND m."undoneAt" IS NULL))
)`);

/** The stage a lead is counted in — deletedLeadColumn, in SQL. */
const STAGE_SQL = Prisma.raw(
  `CASE WHEN e."deletedAt" IS NULL OR e.stage::text IN (${PARKED_STAGES.map((s) => `'${s}'`).join(", ")})
        THEN e.stage::text ELSE 'lost' END`,
);

/** The stages a widget leaves out without being asked to by a filter. */
function leadPass(w: Widget): Prisma.Sql {
  const out = [
    ...(includesNonLeads(w) ? [] : ["non_leads"]),
    ...(excludesLost(w) ? ["lost"] : []),
  ];
  if (!out.length) return Prisma.sql`TRUE AS pass_lead`;
  return Prisma.raw(`(stage NOT IN (${out.map((s) => `'${s}'`).join(", ")})) AS pass_lead`);
}

export function includesNonLeads(w: Widget): boolean {
  return w.includeNonLeads || (w.filters.stages?.includes("non_leads") ?? false);
}

export function leadFilters(w: Widget): ActiveFilter[] {
  const f = w.filters;
  return [
    ageRangeFilter(f.age, PLAUSIBLE_AGE_MIN, PLAUSIBLE_AGE_MAX),
    listFilter("gender", f.genders, (v) => Prisma.sql`gender_key IN (${Prisma.join(v)})`, Prisma.sql`gender_key IS NULL`),
    listFilter(
      "city",
      f.cities,
      (v) => Prisma.sql`city_key IN (${Prisma.join(v)})`,
      Prisma.sql`city_key IS NULL`,
      normalizeValue,
    ),
    listFilter("source", f.sources, sourceInSql, Prisma.sql`FALSE`),
    listFilter("stage", f.stages, (v) => Prisma.sql`stage IN (${Prisma.join(v)})`, Prisma.sql`FALSE`),
    listFilter(
      "campaign",
      f.campaigns,
      (v) => Prisma.sql`campaign_key IN (${Prisma.join(v)})`,
      Prisma.sql`campaign_key IS NULL`,
      normalizeValue,
    ),
    listFilter(
      "tag",
      f.tags,
      (v) => Prisma.sql`tags && ARRAY[${Prisma.join(v)}]::text[]`,
      Prisma.sql`cardinality(tags) = 0`,
    ),
    listFilter("staff", f.staff, (v) => Prisma.sql`staff_key IN (${Prisma.join(v)})`, Prisma.sql`staff_key IS NULL`),
  ].filter((x): x is ActiveFilter => x != null);
}

/** A timestamp as the columns hold it: naive UTC. Passing text and casting
 *  keeps the database session's time zone out of the comparison. */
export function utcLiteral(d: Date): string {
  return d.toISOString().replace("T", " ").replace("Z", "");
}

/** Tags that only repeat a column analytics already groups by — and whose
 *  stored copy can lag behind it (see syncTagsForGuest). "p:" is retired. */
const TAG_ARRAY_SQL = Prisma.raw(
  `ARRAY(SELECT DISTINCT u.t FROM unnest(e.tags || g.tags) AS u(t)
          WHERE u.t <> '' AND u.t NOT LIKE 'age:%' AND u.t NOT LIKE 'source:%'
            AND u.t NOT LIKE 'campaign:%' AND u.t NOT LIKE 'p:%')`,
);

function needsTags(w: Widget): boolean {
  return usesDimension(w, "tag") || Boolean(w.filters.tags?.length);
}

/**
 * Two CTEs: `attrs`, one row per lead in the date range with every attribute
 * cleaned up, and `rows`, the same with one pass_<field> flag per active
 * filter. Filters are flags rather than a WHERE clause so the coverage query
 * can ask what the numbers would be without any one of them.
 */
function rowsCte(w: Widget, now: Date, filters: ActiveFilter[]): Prisma.Sql {
  const range = resolveDateRange(w.filters.date, now);
  const where: Prisma.Sql[] = [COUNTABLE_SQL];
  if (range.from) where.push(Prisma.sql`e."createdAt" >= ${utcLiteral(range.from)}::timestamp`);
  if (range.to) where.push(Prisma.sql`e."createdAt" < ${utcLiteral(range.to)}::timestamp`);
  // Only a lost lead has a reason to lose. Counting the rest as "no reason
  // recorded" would bury the real answers under every open lead.
  if (usesDimension(w, "lost_reason")) where.push(Prisma.sql`${STAGE_SQL} = 'lost'`);

  const flags = filters.map(flagColumn);
  flags.push(leadPass(w));

  return Prisma.sql`
    attrs AS (
      SELECT
        t.id, t."guestId", t.stage, t.source, t.ist, t.tags, t.gender_key,
        t.staff_key, t.staff_label,
        (t.stage IN (${Prisma.join([...WON_STAGES])})) AS is_won,
        CASE WHEN t.born_age BETWEEN ${PLAUSIBLE_AGE_MIN}::int AND ${PLAUSIBLE_AGE_MAX}::int THEN t.born_age::int
             WHEN t.stated_age BETWEEN ${PLAUSIBLE_AGE_MIN}::int AND ${PLAUSIBLE_AGE_MAX}::int THEN t.stated_age::int
        END AS age,
        -- Something is written on the card, and none of it can be believed.
        (COALESCE(t.born_age, t.stated_age) IS NOT NULL
          AND COALESCE(t.born_age NOT BETWEEN ${PLAUSIBLE_AGE_MIN}::int AND ${PLAUSIBLE_AGE_MAX}::int, TRUE)
          AND COALESCE(t.stated_age NOT BETWEEN ${PLAUSIBLE_AGE_MIN}::int AND ${PLAUSIBLE_AGE_MAX}::int, TRUE)) AS age_implausible,
        CASE WHEN t.city_text ~ ${NOT_A_CITY_PATTERN} THEN NULL ELSE lower(t.city_text) END AS city_key,
        CASE WHEN t.city_text ~ ${NOT_A_CITY_PATTERN} THEN NULL ELSE t.city_text END AS city_label,
        lower(t.campaign_text) AS campaign_key, t.campaign_text AS campaign_label,
        lower(t.lost_text) AS lost_key, t.lost_text AS lost_label
      FROM (
        SELECT
          e.id,
          e."guestId",
          ${STAGE_SQL} AS stage,
          ${sourceKeySql("e")} AS source,
          e."createdAt" + make_interval(mins => ${IST_OFFSET_MINUTES}::int) AS ist,
          floor(extract(epoch FROM (${utcLiteral(now)}::timestamp - g."dateOfBirth")) / ${SECONDS_PER_YEAR}::numeric) AS born_age,
          -- A form's stated age, moved on by the whole years since it said so.
          NULLIF(g."formAge", 0)
            + trunc(extract(epoch FROM (${utcLiteral(now)}::timestamp - g."formAgeOn"::timestamp)) / ${SECONDS_PER_YEAR}::numeric) AS stated_age,
          ${genderSql(Prisma.sql`g.gender`)} AS gender_key,
          ${cleanTextSql(Prisma.sql`g.city`)} AS city_text,
          ${cleanTextSql(Prisma.sql`e."campaignLabel"`)} AS campaign_text,
          ${cleanTextSql(Prisma.sql`e."lostReason"`)} AS lost_text,
          NULLIF(e."assignedToSub", '') AS staff_key,
          CASE WHEN NULLIF(e."assignedToSub", '') IS NOT NULL THEN NULLIF(e."assignedToName", '') END AS staff_label,
          ${needsTags(w) ? TAG_ARRAY_SQL : Prisma.sql`'{}'::text[]`} AS tags
        FROM "Enquiry" e
        JOIN "Guest" g ON g.id = e."guestId"
        WHERE ${Prisma.join(where, " AND ")}
      ) t
    ),
    rows AS (SELECT attrs.*, ${Prisma.join(flags, ", ")} FROM attrs)`;
}

function dimensionSql(dim: Dimension, w: Widget): DimensionSql {
  switch (dim) {
    case "age_group":
      return {
        key: bandSql("f.age", w.ageBands.map((start, i) => ({ start, key: `age${i + 1}` })), "age0"),
        label: NO_LABEL,
      };
    case "gender":
      return { key: keyOrUnknown("f.gender_key"), label: NO_LABEL };
    case "city":
      return { key: keyOrUnknown("f.city_key"), label: Prisma.sql`f.city_label` };
    case "source":
      return { key: Prisma.sql`f.source`, label: NO_LABEL };
    case "stage":
      return { key: Prisma.sql`f.stage`, label: NO_LABEL };
    case "campaign":
      return { key: keyOrUnknown("f.campaign_key"), label: Prisma.sql`f.campaign_label` };
    case "tag":
      return { key: keyOrUnknown("tg.tag"), label: NO_LABEL };
    case "staff":
      return { key: keyOrUnknown("f.staff_key"), label: Prisma.sql`f.staff_label` };
    case "lost_reason":
      return { key: keyOrUnknown("f.lost_key"), label: Prisma.sql`f.lost_label` };
    case "month":
    case "week":
    case "weekday":
      return { key: timeBucketSql(dim, "f.ist"), label: NO_LABEL };
    default:
      // The schema keeps visit groupings away from lead widgets.
      throw new Error(`Not a lead grouping: ${dim}`);
  }
}

/** The biggest groups, ranked by what the widget counts. A rate is ranked by
 *  how many leads it rests on — by the rate itself, one lucky lead tops it. */
function rankOrder(w: Widget): Prisma.Sql {
  if (w.metric === "guests") return Prisma.raw(`count(DISTINCT person) DESC`);
  if (w.metric === "won") {
    return Prisma.raw(`count(DISTINCT record_id) FILTER (WHERE is_won) DESC, count(DISTINCT record_id) DESC`);
  }
  return Prisma.raw(`count(DISTINCT record_id) DESC`);
}

export function leadDataQuery(w: Widget, now: Date, full: boolean): Prisma.Sql {
  const filters = leadFilters(w);
  const group = w.groupBy ? dimensionSql(w.groupBy, w) : NO_DIMENSION;
  const split = w.splitBy ? dimensionSql(w.splitBy, w) : NO_DIMENSION;
  const unnestTags = usesDimension(w, "tag")
    ? Prisma.sql`LEFT JOIN LATERAL unnest(f.tags) AS tg(tag) ON TRUE`
    : Prisma.empty;

  return groupedQuery({
    ctes: rowsCte(w, now, filters),
    keyed: Prisma.sql`
      SELECT f.id AS record_id, f."guestId" AS person, f.is_won,
             ${group.key} AS g_raw, ${group.label} AS g_label,
             ${split.key} AS s_raw, ${split.label} AS s_label
      FROM (SELECT * FROM rows WHERE ${passes(filters, BASE_FLAGS)}) f
      ${unnestTags}`,
    measures: {
      records: Prisma.sql`count(DISTINCT record_id)`,
      people: Prisma.sql`count(DISTINCT person)`,
      won: Prisma.sql`count(DISTINCT record_id) FILTER (WHERE is_won)`,
    },
    rank: rankOrder(w),
    gLimit: foldLimit(w, "group", full),
    sLimit: foldLimit(w, "split", full),
  });
}

/** The fields whose completeness a widget has to own up to: everything it
 *  groups, splits or filters by. */
export function leadCoverageFields(w: Widget): FieldId[] {
  const used = new Set<FieldId>(leadFilters(w).map((f) => f.field));
  for (const dim of [w.groupBy, w.splitBy]) {
    const field = dim ? dimensionField(dim, "leads") : null;
    if (field) used.add(field);
  }
  return FIELD_IDS.filter((f) => used.has(f));
}

export function leadCoverageQuery(w: Widget, now: Date): Prisma.Sql {
  const filters = leadFilters(w);
  const columns = coverageColumns({
    unit: Prisma.raw(w.metric === "guests" ? `count(DISTINCT "guestId")` : `count(*)`),
    filters,
    base: BASE_FLAGS,
    fields: leadCoverageFields(w),
    known: KNOWN_SQL,
  });
  // Always leads, whatever is counted: it is cards being left out.
  const leftOut = (stage: string, left: boolean) =>
    Prisma.sql`(count(*) FILTER (WHERE ${passes(filters, [])} AND ${left}::boolean AND stage = ${stage}))::int`;
  columns.push(
    Prisma.sql`${leftOut("non_leads", !includesNonLeads(w))} AS non_leads`,
    Prisma.sql`${leftOut("lost", excludesLost(w))} AS lost_left_out`,
  );
  return Prisma.sql`WITH ${rowsCte(w, now, filters)} SELECT ${Prisma.join(columns, ", ")} FROM rows`;
}
