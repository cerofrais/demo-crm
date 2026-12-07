/**
 * The parts of a query both data sources share: filters as pass/fail flags,
 * folding a long tail into "Other", the grouped count and the coverage count.
 * Server only.
 *
 * Nothing from the client is ever part of the SQL text. A widget has already
 * passed the strict schema; its ids pick between fragments written in
 * query-leads.ts and query-visits.ts, and every value travels as a bound
 * parameter through Prisma.sql. The only Prisma.raw calls take constants
 * defined in these files.
 */
import { Prisma } from "@prisma/client";
import { PLACEHOLDER_VALUES } from "./normalize";
import { OTHER, UNKNOWN, type Dimension, type Widget } from "./schema";

/** Split series past this are folded into "Other": with it there are eight
 *  named colours, which is all the palette has. */
export const SPLIT_LIMIT = 7;
/** A donut stops being readable past a handful of slices. */
export const DONUT_LIMIT = 6;
/** A download lists every group by name, up to a bound no real data reaches. */
export const FULL_LIMIT = 5000;

// ---------------------------------------------------------------------------
// Fields
// ---------------------------------------------------------------------------

/** Something about a lead or a visit that can be filtered on or broken down
 *  by, and for which we report how often it is actually filled in. */
export const FIELD_IDS = [
  "arrival_date",
  "age",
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
] as const;
export type FieldId = (typeof FIELD_IDS)[number];

export function usesDimension(w: Widget, dim: Dimension): boolean {
  return w.groupBy === dim || w.splitBy === dim;
}

/** The field behind a grouping. Months and days of leads have none: every lead
 *  has a creation date. A visit's arrival date can be blank. */
export function dimensionField(dim: Dimension, dataset: Widget["dataset"]): FieldId | null {
  if (dim === "month" || dim === "week" || dim === "weekday") return dataset === "visits" ? "arrival_date" : null;
  if (dim === "age_group") return "age";
  return dim;
}

// ---------------------------------------------------------------------------
// Filters
// ---------------------------------------------------------------------------

export interface ActiveFilter {
  field: FieldId;
  /** True when rows with no value for the field get through. */
  keepsUnknown: boolean;
  sql: Prisma.Sql;
}

/**
 * "column is one of these", plus the no-value case when it was asked for.
 * Null when there is nothing to filter on. COALESCE because a NULL column
 * would otherwise make the condition NULL, and NOT NULL is not true.
 */
export function listFilter(
  field: FieldId,
  values: readonly string[] | undefined,
  match: (values: string[]) => Prisma.Sql,
  noValue: Prisma.Sql,
  normalize: (v: string) => string | null = (v) => v,
): ActiveFilter | null {
  if (!values?.length) return null;
  const keepsUnknown = values.includes(UNKNOWN);
  const named = Array.from(
    new Set(
      values
        .filter((v) => v !== UNKNOWN)
        .map(normalize)
        .filter((v): v is string => v != null),
    ),
  );
  const parts: Prisma.Sql[] = [];
  if (named.length) parts.push(match(named));
  if (keepsUnknown) parts.push(noValue);
  // Asked to filter, but on nothing that can match (say, the city "NA"):
  // match nothing. Dropping the filter would answer a different question.
  const sql = parts.length ? Prisma.sql`COALESCE(${Prisma.join(parts, " OR ")}, FALSE)` : Prisma.sql`FALSE`;
  return { field, keepsUnknown, sql };
}

/** Over the `age` column, which is NULL whenever there is no usable age. */
export function ageRangeFilter(age: Widget["filters"]["age"], youngest: number, oldest: number): ActiveFilter | null {
  if (!age || (age.min == null && age.max == null)) return null;
  const inRange = Prisma.sql`(age >= ${age.min ?? youngest}::int AND age <= ${age.max ?? oldest}::int)`;
  return {
    field: "age",
    keepsUnknown: age.includeUnknown,
    sql: age.includeUnknown ? Prisma.sql`COALESCE(${inRange}, TRUE)` : Prisma.sql`COALESCE(${inRange}, FALSE)`,
  };
}

export function flagColumn(f: ActiveFilter): Prisma.Sql {
  return Prisma.sql`${f.sql} AS ${Prisma.raw(`pass_${f.field}`)}`;
}

/**
 * AND of the pass flags: one per active filter, plus the data source's own
 * inclusion flags (`base`), optionally leaving some out.
 */
export function passes(
  filters: ActiveFilter[],
  base: readonly string[],
  except: readonly string[] = [],
): Prisma.Sql {
  const names = [...filters.map((f) => `pass_${f.field}`), ...base].filter((n) => !except.includes(n));
  return Prisma.raw(names.length ? names.join(" AND ") : "TRUE");
}

// ---------------------------------------------------------------------------
// Cleaning values
// ---------------------------------------------------------------------------

/** One space between words, no trailing punctuation; NULL when nothing real
 *  is left. `column` is a constant. The TypeScript twin is normalizeValue. */
export function cleanTextSql(column: Prisma.Sql): Prisma.Sql {
  const text = Prisma.sql`NULLIF(rtrim(btrim(regexp_replace(${column}, '\\s+', ' ', 'g')), ' ,.;'), '')`;
  return Prisma.sql`CASE WHEN lower(${text}) IN (${Prisma.join(PLACEHOLDER_VALUES)}) THEN NULL ELSE ${text} END`;
}

export function genderSql(column: Prisma.Sql): Prisma.Sql {
  return Prisma.sql`CASE lower(btrim(${column}))
            WHEN 'female' THEN 'female' WHEN 'f' THEN 'female'
            WHEN 'male' THEN 'male' WHEN 'm' THEN 'male'
            WHEN 'other' THEN 'other'
          END`;
}

// ---------------------------------------------------------------------------
// Grouping
// ---------------------------------------------------------------------------

export interface DimensionSql {
  key: Prisma.Sql;
  /** The name as typed, for dimensions whose names come from the data. */
  label: Prisma.Sql;
}

export const NO_LABEL = Prisma.sql`NULL::text`;
export const NO_DIMENSION: DimensionSql = { key: Prisma.sql`''::text`, label: NO_LABEL };

export function keyOrUnknown(column: string): Prisma.Sql {
  return Prisma.sql`COALESCE(${Prisma.raw(column)}, ${UNKNOWN}::text)`;
}

/** Bands over a number column: the highest start is tested first, so the first
 *  match is the right one. Keys come from our own lists. */
export function bandSql(column: string, bands: { start: number; key: string }[], lowestKey: string): Prisma.Sql {
  const col = Prisma.raw(column);
  const whens = [...bands].reverse().map((b) => Prisma.sql`WHEN ${col} >= ${b.start}::int THEN ${b.key}::text`);
  return Prisma.sql`CASE WHEN ${col} IS NULL THEN ${UNKNOWN}::text ${Prisma.join(whens, " ")} ELSE ${lowestKey}::text END`;
}

/** Calendar buckets of a column that already holds Indian time (or a plain
 *  date). Postgres weeks start on Monday, as the weekly report's do. */
export function timeBucketSql(dim: "month" | "week" | "weekday", column: string): Prisma.Sql {
  const col = Prisma.raw(column);
  const key =
    dim === "month"
      ? Prisma.sql`to_char(date_trunc('month', ${col}), 'YYYY-MM-DD')`
      : dim === "week"
        ? Prisma.sql`to_char(date_trunc('week', ${col}), 'YYYY-MM-DD')`
        : Prisma.sql`extract(isodow FROM ${col})::int::text`;
  return Prisma.sql`COALESCE(${key}, ${UNKNOWN}::text)`;
}

const LONG_TAIL: readonly Dimension[] = [
  "city",
  "source",
  "campaign",
  "tag",
  "staff",
  "lost_reason",
  "nationality",
  "occupancy",
];

/** How many groups to name before folding the rest; null for dimensions that
 *  are never folded (bands, months, weekdays). */
export function foldLimit(w: Widget, role: "group" | "split", full: boolean): number | null {
  const dim = role === "group" ? w.groupBy : w.splitBy;
  if (!dim) return null;
  const foldsStage = dim === "stage" && (role === "split" || w.chart === "donut");
  if (!LONG_TAIL.includes(dim) && !foldsStage) return null;
  if (full) return FULL_LIMIT;
  if (role === "split") return SPLIT_LIMIT;
  return w.chart === "donut" ? Math.min(w.limit, DONUT_LIMIT) : w.limit;
}

function rankCte(name: "g_rank" | "s_rank", column: "g_raw" | "s_raw", order: Prisma.Sql): Prisma.Sql {
  const col = Prisma.raw(column);
  return Prisma.sql`${Prisma.raw(name)} AS (
    SELECT ${col} AS raw,
           row_number() OVER (ORDER BY ${order}, ${col}) AS rn,
           count(*) OVER () AS n
    FROM keyed WHERE ${col} <> ${UNKNOWN}::text
    GROUP BY ${col}
  )`;
}

/** Folding a single leftover would swap its name for "Other" and save no room,
 *  so folding only starts when at least two would go into it. */
function foldExpr(column: "g_raw" | "s_raw", alias: "gr" | "sr", limit: number): Prisma.Sql {
  const col = Prisma.raw(`k.${column}`);
  const a = Prisma.raw(alias);
  return Prisma.sql`CASE WHEN ${col} = ${UNKNOWN}::text OR ${a}.n <= ${limit + 1}::int OR ${a}.rn <= ${limit}::int
    THEN ${col} ELSE ${OTHER}::text END`;
}

export interface DataRow {
  gk: string | null;
  sk: string | null;
  /** 1 when this row is a total over all groups / all series. */
  g_all: number;
  s_all: number;
  /** Leads, or visit rows. */
  records: number;
  /** Distinct guests, or distinct visitors. */
  people: number;
  /** Leads booked or converted. */
  won: number;
  /** Distinct visitors who have two or more visits. */
  repeaters: number;
  /** Guest-nights. */
  nights: number;
  /** Overnight visits whose length is known: what an average rests on. */
  stays: number;
  /** How many distinct values sit behind this key — more than one for "Other". */
  g_members: number;
  s_members: number;
  g_label: string | null;
  s_label: string | null;
}

export type Measure = "records" | "people" | "won" | "repeaters" | "nights" | "stays";

/**
 * `source` must select record_id, person, is_won, is_repeater, nights and
 * is_stay, then g_raw, g_label, s_raw and s_label.
 *
 * Counts per group, per series, per cell and overall, in one pass. GROUPING
 * SETS matters beyond speed: distinct people, and leads carrying several tags,
 * can't be totalled by adding the parts up, so every total is counted from the
 * rows themselves.
 */
export function groupedQuery(opts: {
  ctes: Prisma.Sql;
  keyed: Prisma.Sql;
  /** SQL for each measure this data source has; the rest are zero. */
  measures: Partial<Record<Measure, Prisma.Sql>>;
  /** How groups are ranked when deciding which to name. */
  rank: Prisma.Sql;
  gLimit: number | null;
  sLimit: number | null;
}): Prisma.Sql {
  const { gLimit, sLimit } = opts;
  const ranks: Prisma.Sql[] = [];
  if (gLimit != null) ranks.push(rankCte("g_rank", "g_raw", opts.rank));
  if (sLimit != null) ranks.push(rankCte("s_rank", "s_raw", opts.rank));
  const measure = (name: Measure) =>
    Prisma.sql`(${opts.measures[name] ?? Prisma.sql`0`})::int AS ${Prisma.raw(name)}`;

  return Prisma.sql`
    WITH ${opts.ctes},
    keyed AS (${opts.keyed}),
    ${ranks.length ? Prisma.sql`${Prisma.join(ranks, ", ")},` : Prisma.empty}
    folded AS (
      SELECT k.*,
             ${gLimit != null ? foldExpr("g_raw", "gr", gLimit) : Prisma.sql`k.g_raw`} AS gk,
             ${sLimit != null ? foldExpr("s_raw", "sr", sLimit) : Prisma.sql`k.s_raw`} AS sk
      FROM keyed k
      ${gLimit != null ? Prisma.sql`LEFT JOIN g_rank gr ON gr.raw = k.g_raw` : Prisma.empty}
      ${sLimit != null ? Prisma.sql`LEFT JOIN s_rank sr ON sr.raw = k.s_raw` : Prisma.empty}
    )
    SELECT gk, sk,
           GROUPING(gk)::int AS g_all,
           GROUPING(sk)::int AS s_all,
           ${Prisma.join((["records", "people", "won", "repeaters", "nights", "stays"] as const).map(measure), ", ")},
           count(DISTINCT g_raw)::int AS g_members,
           count(DISTINCT s_raw)::int AS s_members,
           mode() WITHIN GROUP (ORDER BY g_label) AS g_label,
           mode() WITHIN GROUP (ORDER BY s_label) AS s_label
    FROM folded
    GROUP BY GROUPING SETS ((gk, sk), (gk), (sk), ())`;
}

// ---------------------------------------------------------------------------
// Coverage
// ---------------------------------------------------------------------------

/** Columns: matched; <field>_total and <field>_known for each covered field;
 *  age_implausible; and the data source's counts of what it left out. */
export type CoverageRow = Record<string, number>;

/**
 * For each field: of the rows that match everything ELSE the widget asks for,
 * how many have a value? The field's own filter is left out, because it is the
 * thing quietly removing the unknowns.
 */
export function coverageColumns(opts: {
  /** count(*) or count(DISTINCT person). */
  unit: Prisma.Sql;
  filters: ActiveFilter[];
  base: readonly string[];
  fields: readonly FieldId[];
  known: Partial<Record<FieldId, string>>;
  /** Conditions narrowing one field's population, or flags it drops. */
  only?: Partial<Record<FieldId, string>>;
  except?: Partial<Record<FieldId, string[]>>;
}): Prisma.Sql[] {
  const count = (condition: Prisma.Sql, name: string) =>
    Prisma.sql`(${opts.unit} FILTER (WHERE ${condition}))::int AS ${Prisma.raw(name)}`;

  const columns: Prisma.Sql[] = [count(passes(opts.filters, opts.base), "matched")];
  for (const field of opts.fields) {
    let population = passes(opts.filters, opts.base, [`pass_${field}`, ...(opts.except?.[field] ?? [])]);
    const only = opts.only?.[field];
    if (only) population = Prisma.sql`${population} AND ${Prisma.raw(only)}`;
    columns.push(
      count(population, `${field}_total`),
      count(Prisma.sql`${population} AND ${Prisma.raw(opts.known[field] ?? "TRUE")}`, `${field}_known`),
    );
    if (field === "age") columns.push(count(Prisma.sql`${population} AND age_implausible`, "age_implausible"));
  }
  return columns;
}
