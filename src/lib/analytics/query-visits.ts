/**
 * A visit widget → SQL, over VisitRecord: the front office's guest list, one
 * row per person per visit. Server only.
 *
 * What is counted:
 *  • rows marked "did not arrive" and arrivals after today (in India) are left
 *    out unless the widget asks for them, and counted so the widget can say so;
 *  • arrivalDate is a plain calendar date and is never moved between time
 *    zones;
 *  • a VISITOR is the matched CRM guest, else the phone number, else the name.
 *    Companions listed under one phone number therefore count as one visitor;
 *  • a REPEAT visitor has arrivals on two or more different dates, anywhere in
 *    the whole history — not just inside the widget's dates and filters. Dates,
 *    not rows: two companions on one number arriving together are not a repeat;
 *  • a visit is a "repeat" one when the same visitor had arrived on an earlier
 *    date, "new" otherwise;
 *  • age is the one written on the list for that visit;
 *  • gender and city are the matched guest's; "lead source" is the source of
 *    that guest's earliest lead, Non-Leads aside.
 *
 * The free-text `details` column (remarks about individuals) is never
 * selected, and names, phones and e-mail addresses never leave the database:
 * the name and phone are only used, inside it, to tell visitors apart.
 */
import { Prisma } from "@prisma/client";
import { resolveVisitRange } from "./date-range";
import { NATIONALITIES, NOT_A_CITY_PATTERN, nationalityKey, normalizeValue } from "./normalize";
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
import {
  MAX_PLAUSIBLE_NIGHTS,
  NIGHT_BANDS,
  PLAUSIBLE_AGE_MAX,
  VISIT_AGE_MIN,
  type Dimension,
  type Widget,
} from "./schema";
import { sourceInSql, sourceKeySql } from "./source-sql";

const KNOWN_SQL: Partial<Record<FieldId, string>> = {
  arrival_date: "arrival IS NOT NULL",
  age: "age IS NOT NULL",
  gender: "gender_key IS NOT NULL",
  city: "city_key IS NOT NULL",
  source: "source IS NOT NULL",
  payment_type: "payment_key IS NOT NULL",
  occupancy: "occupancy_key IS NOT NULL",
  nationality: "nationality_key IS NOT NULL",
  nights: "nights IS NOT NULL",
  visit_kind: "TRUE",
  visitor_type: "visitor_key IS NOT NULL",
  crm_match: "crm_key = 'matched'",
};

/** Which rows are in at all: dated if the question has dates, arrived, and not
 *  still in the future. */
export const VISIT_BASE_FLAGS = ["pass_dated", "pass_arrived", "pass_upcoming"] as const;

export function countsVisitors(w: Widget): boolean {
  return w.metric === "visitors" || w.metric === "repeat_visitors";
}

export function visitFilters(w: Widget): ActiveFilter[] {
  const f = w.filters;
  const oneOf = (column: string) => (v: string[]) => Prisma.sql`${Prisma.raw(column)} IN (${Prisma.join(v)})`;
  const blank = (column: string) => Prisma.sql`${Prisma.raw(column)} IS NULL`;
  const never = Prisma.sql`FALSE`;
  return [
    ageRangeFilter(f.age, VISIT_AGE_MIN, PLAUSIBLE_AGE_MAX),
    listFilter("gender", f.genders, oneOf("gender_key"), blank("gender_key")),
    listFilter("city", f.cities, oneOf("city_key"), blank("city_key"), normalizeValue),
    listFilter("source", f.sources, sourceInSql, never),
    listFilter("payment_type", f.paymentTypes, oneOf("payment_key"), blank("payment_key")),
    listFilter("occupancy", f.occupancies, oneOf("occupancy_key"), blank("occupancy_key"), normalizeValue),
    listFilter("nationality", f.nationalities, oneOf("nationality_key"), blank("nationality_key"), nationalityKey),
    listFilter("visit_kind", f.visitKinds, oneOf("kind_key"), never),
    listFilter("visitor_type", f.visitorTypes, oneOf("visitor_key"), blank("visitor_key")),
    listFilter("crm_match", f.crmMatch, oneOf("crm_key"), never),
  ].filter((x): x is ActiveFilter => x != null);
}

/** "u.s.a" → "united states", from the same list the filters use. */
function nationalityKeySql(column: string): Prisma.Sql {
  const col = Prisma.raw(column);
  const whens = NATIONALITIES.map(
    (n) => Prisma.sql`WHEN replace(lower(${col}), '.', '') IN (${Prisma.join(n.aliases)}) THEN ${n.key}::text`,
  );
  return Prisma.sql`CASE ${Prisma.join(whens, " ")} ELSE lower(${col}) END`;
}

/** Folded nationalities are named from the list, so only the others carry the
 *  spelling from the sheet. */
function nationalityLabelSql(column: string): Prisma.Sql {
  const col = Prisma.raw(column);
  const aliases = NATIONALITIES.flatMap((n) => n.aliases);
  return Prisma.sql`CASE WHEN replace(lower(${col}), '.', '') IN (${Prisma.join(aliases)}) THEN NULL ELSE ${col} END`;
}

function needsLeadSource(w: Widget): boolean {
  return usesDimension(w, "source") || Boolean(w.filters.sources?.length);
}

/**
 * `attrs`, one row per visit in the window with every attribute cleaned up,
 * and `rows`, the same with the pass flags.
 *
 * Nights: a day tour is none; an overnight stay of none, or of more than a
 * year, is a mistake on the sheet and counts as unknown. A matched guest who
 * has since been deleted is not read, so their visit counts as unmatched.
 */
function rowsCte(w: Widget, now: Date, filters: ActiveFilter[]): Prisma.Sql {
  const range = resolveVisitRange(w, now);
  const today = Prisma.sql`${range.today}::date`;
  const bounds: Prisma.Sql[] = [];
  if (range.fromDay) bounds.push(Prisma.sql`v."arrivalDate" >= ${range.fromDay}::date`);
  if (range.toDay) bounds.push(Prisma.sql`v."arrivalDate" <= ${range.toDay}::date`);
  const bounded = bounds.length > 0;
  // Undated rows are let through here and flagged, so they can be counted.
  const where = bounded
    ? Prisma.sql`WHERE v."arrivalDate" IS NULL OR (${Prisma.join(bounds, " AND ")})`
    : Prisma.empty;

  const flags = filters.map(flagColumn);
  flags.push(
    bounded ? Prisma.sql`(arrival IS NOT NULL) AS pass_dated` : Prisma.sql`TRUE AS pass_dated`,
    w.includeNoShows ? Prisma.sql`TRUE AS pass_arrived` : Prisma.sql`(NOT no_show) AS pass_arrived`,
    w.includeUpcoming
      ? Prisma.sql`TRUE AS pass_upcoming`
      : Prisma.sql`(arrival IS NULL OR arrival <= ${today}) AS pass_upcoming`,
  );

  // The earliest lead of each guest who appears on the list.
  const firstSource = needsLeadSource(w)
    ? Prisma.sql`
    first_source AS (
      SELECT DISTINCT ON (e."guestId") e."guestId" AS guest_id, ${sourceKeySql("e")} AS source
      FROM "Enquiry" e
      WHERE e."deletedAt" IS NULL AND e.stage <> 'non_leads'
        AND e."guestId" IN (SELECT "guestId" FROM "VisitRecord" WHERE "guestId" IS NOT NULL)
      ORDER BY e."guestId", e."createdAt", e.id
    ),`
    : Prisma.empty;

  return Prisma.sql`
    ${firstSource}
    visit_people AS (
      SELECT v.id,
             CASE
               WHEN v."guestId" IS NOT NULL THEN 'g:' || v."guestId"
               WHEN NULLIF(btrim(v.phone), '') IS NOT NULL THEN 'p:' || btrim(v.phone)
               WHEN btrim(v."guestName") <> '' THEN 'n:' || lower(btrim(regexp_replace(v."guestName", '\\s+', ' ', 'g')))
               ELSE 'r:' || v.id
             END AS person
      FROM "VisitRecord" v
    ),
    history AS (
      SELECT p.person,
             min(v."arrivalDate") FILTER (WHERE v."arrivalDate" <= ${today}) AS first_arrival,
             count(DISTINCT v."arrivalDate")
               FILTER (WHERE v."arrivalDate" <= ${today} OR ${w.includeUpcoming}::boolean) AS visit_dates
      FROM "VisitRecord" v
      JOIN visit_people p ON p.id = v.id
      WHERE NOT v."didNotArrive"
      GROUP BY p.person
    ),
    attrs AS (
      SELECT
        t.id, t.person, t.arrival, t.no_show, t.day_visit, t.nights, t.payment_key, t.gender_key, t.source,
        CASE WHEN t.raw_age BETWEEN ${VISIT_AGE_MIN}::int AND ${PLAUSIBLE_AGE_MAX}::int THEN t.raw_age END AS age,
        (t.raw_age IS NOT NULL
          AND t.raw_age NOT BETWEEN ${VISIT_AGE_MIN}::int AND ${PLAUSIBLE_AGE_MAX}::int) AS age_implausible,
        CASE WHEN t.city_text ~ ${NOT_A_CITY_PATTERN} THEN NULL ELSE lower(t.city_text) END AS city_key,
        CASE WHEN t.city_text ~ ${NOT_A_CITY_PATTERN} THEN NULL ELSE t.city_text END AS city_label,
        lower(t.occupancy_text) AS occupancy_key, t.occupancy_text AS occupancy_label,
        ${nationalityKeySql("t.nationality_text")} AS nationality_key,
        ${nationalityLabelSql("t.nationality_text")} AS nationality_label,
        CASE WHEN t.day_visit THEN 'day' ELSE 'overnight' END AS kind_key,
        CASE WHEN t.crm_id IS NULL THEN 'unmatched' ELSE 'matched' END AS crm_key,
        CASE WHEN t.arrival IS NULL THEN NULL
             WHEN t.first_arrival < t.arrival THEN 'repeat'
             ELSE 'new' END AS visitor_key,
        COALESCE(t.visit_dates >= 2, FALSE) AS is_repeater
      FROM (
        SELECT
          v.id,
          p.person,
          v."arrivalDate" AS arrival,
          v."didNotArrive" AS no_show,
          v."dayVisit" AS day_visit,
          v.age AS raw_age,
          CASE WHEN v."dayVisit" THEN 0
               WHEN v.nights BETWEEN 1 AND ${MAX_PLAUSIBLE_NIGHTS}::int THEN v.nights END AS nights,
          CASE WHEN v."paymentType" <> 'unknown' THEN v."paymentType"::text END AS payment_key,
          ${cleanTextSql(Prisma.sql`v.occupancy`)} AS occupancy_text,
          ${cleanTextSql(Prisma.sql`v.nationality`)} AS nationality_text,
          g.id AS crm_id,
          ${genderSql(Prisma.sql`g.gender`)} AS gender_key,
          ${cleanTextSql(Prisma.sql`g.city`)} AS city_text,
          ${needsLeadSource(w) ? Prisma.sql`fs.source` : Prisma.sql`NULL::text`} AS source,
          h.first_arrival,
          h.visit_dates
        FROM "VisitRecord" v
        JOIN visit_people p ON p.id = v.id
        LEFT JOIN history h ON h.person = p.person
        LEFT JOIN "Guest" g ON g.id = v."guestId" AND g."deletedAt" IS NULL
        ${needsLeadSource(w) ? Prisma.sql`LEFT JOIN first_source fs ON fs.guest_id = g.id` : Prisma.empty}
        ${where}
      ) t
    ),
    rows AS (SELECT attrs.*, ${Prisma.join(flags, ", ")} FROM attrs)`;
}

function dimensionSql(dim: Dimension, w: Widget): DimensionSql {
  switch (dim) {
    case "month":
    case "week":
    case "weekday":
      // Cast to a plain timestamp: date_trunc on a bare date would go through
      // the session's time zone.
      return { key: timeBucketSql(dim, "f.arrival::timestamp"), label: NO_LABEL };
    case "age_group":
      return {
        key: bandSql("f.age", w.ageBands.map((start, i) => ({ start, key: `age${i + 1}` })), "age0"),
        label: NO_LABEL,
      };
    case "nights":
      return {
        key: bandSql(
          "f.nights",
          NIGHT_BANDS.slice(1).map((b) => ({ start: b.min, key: b.key })),
          NIGHT_BANDS[0].key,
        ),
        label: NO_LABEL,
      };
    case "payment_type":
      return { key: keyOrUnknown("f.payment_key"), label: NO_LABEL };
    case "occupancy":
      return { key: keyOrUnknown("f.occupancy_key"), label: Prisma.sql`f.occupancy_label` };
    case "nationality":
      return { key: keyOrUnknown("f.nationality_key"), label: Prisma.sql`f.nationality_label` };
    case "visit_kind":
      return { key: Prisma.sql`f.kind_key`, label: NO_LABEL };
    case "visitor_type":
      return { key: keyOrUnknown("f.visitor_key"), label: NO_LABEL };
    case "crm_match":
      return { key: Prisma.sql`f.crm_key`, label: NO_LABEL };
    case "gender":
      return { key: keyOrUnknown("f.gender_key"), label: NO_LABEL };
    case "city":
      return { key: keyOrUnknown("f.city_key"), label: Prisma.sql`f.city_label` };
    case "source":
      return { key: keyOrUnknown("f.source"), label: NO_LABEL };
    default:
      // The schema keeps lead groupings away from visit widgets.
      throw new Error(`Not a visit grouping: ${dim}`);
  }
}

function rankOrder(w: Widget): Prisma.Sql {
  switch (w.metric) {
    case "visitors":
      return Prisma.raw(`count(DISTINCT person) DESC`);
    case "repeat_visitors":
      return Prisma.raw(`count(DISTINCT person) FILTER (WHERE is_repeater) DESC, count(DISTINCT person) DESC`);
    case "guest_nights":
      return Prisma.raw(`COALESCE(sum(nights), 0) DESC, count(*) DESC`);
    default:
      return Prisma.raw(`count(*) DESC`);
  }
}

export function visitDataQuery(w: Widget, now: Date, full: boolean): Prisma.Sql {
  const filters = visitFilters(w);
  const group = w.groupBy ? dimensionSql(w.groupBy, w) : NO_DIMENSION;
  const split = w.splitBy ? dimensionSql(w.splitBy, w) : NO_DIMENSION;

  return groupedQuery({
    ctes: rowsCte(w, now, filters),
    keyed: Prisma.sql`
      SELECT f.id AS record_id, f.person, f.is_repeater, f.nights,
             (NOT f.day_visit AND f.nights IS NOT NULL) AS is_stay,
             ${group.key} AS g_raw, ${group.label} AS g_label,
             ${split.key} AS s_raw, ${split.label} AS s_label
      FROM (SELECT * FROM rows WHERE ${passes(filters, VISIT_BASE_FLAGS)}) f`,
    measures: {
      records: Prisma.sql`count(*)`,
      people: Prisma.sql`count(DISTINCT person)`,
      repeaters: Prisma.sql`count(DISTINCT person) FILTER (WHERE is_repeater)`,
      nights: Prisma.sql`COALESCE(sum(nights), 0)`,
      stays: Prisma.sql`count(*) FILTER (WHERE is_stay)`,
    },
    rank: rankOrder(w),
    gLimit: foldLimit(w, "group", full),
    sLimit: foldLimit(w, "split", full),
  });
}

export function visitCoverageFields(w: Widget): FieldId[] {
  const used = new Set<FieldId>(visitFilters(w).map((f) => f.field));
  for (const dim of [w.groupBy, w.splitBy]) {
    const field = dim ? dimensionField(dim, "visits") : null;
    if (field) used.add(field);
  }
  // Adding up or averaging nights rests on knowing them.
  if (w.metric === "guest_nights" || w.metric === "avg_stay") used.add("nights");
  return FIELD_IDS.filter((f) => used.has(f));
}

export function visitCoverageQuery(w: Widget, now: Date): Prisma.Sql {
  const filters = visitFilters(w);
  const columns = coverageColumns({
    unit: Prisma.raw(countsVisitors(w) ? `count(DISTINCT person)` : `count(*)`),
    filters,
    base: VISIT_BASE_FLAGS,
    fields: visitCoverageFields(w),
    known: KNOWN_SQL,
    only: w.metric === "avg_stay" ? { nights: "NOT day_visit" } : {},
    // The date range is what drops undated rows, so leave it out to count them.
    except: { arrival_date: ["pass_dated"] },
  });

  // What was left out, as visit rows, each counted once under one reason.
  const all = passes(filters, []);
  const excluded = (condition: string, name: string) =>
    Prisma.sql`(count(*) FILTER (WHERE ${all} AND ${Prisma.raw(condition)}))::int AS ${Prisma.raw(name)}`;
  const final = passes(filters, VISIT_BASE_FLAGS);
  columns.push(
    excluded("pass_dated AND NOT pass_arrived", "no_shows"),
    excluded("pass_dated AND pass_arrived AND NOT pass_upcoming", "upcoming"),
    excluded("pass_arrived AND pass_upcoming AND NOT pass_dated", "undated"),
    // Rows beyond the first for one visitor on one arrival date.
    Prisma.sql`(count(*) FILTER (WHERE ${final})
      - count(DISTINCT (person, COALESCE(arrival::text, id))) FILTER (WHERE ${final}))::int AS shared_contact`,
  );

  return Prisma.sql`WITH ${rowsCte(w, now, filters)} SELECT ${Prisma.join(columns, ", ")} FROM rows`;
}
