/** The rows of the Reports tab's source x stage matrix. Client-safe. */
import { SOURCE_NAMES } from "./analytics/labels";
import { STAGES } from "./kanban";
import { SOURCE_IDS } from "./analytics/schema";
import { formIdOfKey, formSourceKey, leadSourceName } from "./lead-source";
import { WEBSITE_FORMS } from "./website-forms";

export interface MatrixRow {
  source: string;
  stage: string;
  count: number;
}

/** Leads that share a source, a stage and a set of tags. */
export interface TaggedMatrixRow extends MatrixRow {
  tags: string[];
}

/** Parked or never leads: shown after the total and left out of it. */
export const PARKED_STAGES = ["staff", "non_leads"] as const;
const UNCOUNTED = new Set<string>(PARKED_STAGES);

const TOTAL = "total";

/** The columns after Source, in the order drawn. */
export const MATRIX_COLUMNS: readonly { id: string; label: string }[] = [
  ...STAGES.filter((s) => !UNCOUNTED.has(s.id)),
  { id: TOTAL, label: "Total" },
  ...STAGES.filter((s) => UNCOUNTED.has(s.id)),
].map(({ id, label }) => ({ id, label }));

/** One cell. A null source is the totals row. */
export function matrixValue(rows: MatrixRow[], source: string | null, column: string): number {
  return rows
    .filter((r) => source === null || r.source === source)
    .filter((r) => (column === TOTAL ? !UNCOUNTED.has(r.stage) : r.stage === column))
    .reduce((sum, r) => sum + r.count, 0);
}

/** The column a deleted lead is counted in: Lost / Dead, unless it was parked
 *  as Staff or was never a lead. */
export function deletedLeadColumn(stage: string): string {
  return UNCOUNTED.has(stage) ? stage : "lost";
}

/**
 * The rows to draw: every channel, plus one for each website form that has a
 * lead in `rows`. Website leads with no form on record stay in the last row of
 * that group.
 */
export function matrixRowIds(rows: MatrixRow[]): string[] {
  const present = new Set(rows.map((r) => r.source).filter((s) => formIdOfKey(s)));
  const listed = WEBSITE_FORMS.map((f) => formSourceKey(f.id));
  const forms = [...listed.filter((k) => present.has(k)), ...[...present].filter((k) => !listed.includes(k)).sort()];
  return SOURCE_IDS.flatMap((id) => {
    return id === "website_form" ? [...forms, id] : [id];
  });
}

export function matrixRowName(id: string): string {
  if (id === "website_form") return "Website (other)";
  return formIdOfKey(id) ? leadSourceName(id) : (SOURCE_NAMES[id] ?? id);
}

/** Add up rows that share a source and stage: grouping by channel and form can
 *  return several for one channel. */
export function mergeMatrixRows(rows: MatrixRow[]): MatrixRow[] {
  const out = new Map<string, MatrixRow>();
  for (const r of rows) {
    const key = `${r.source}|${r.stage}`;
    const seen = out.get(key);
    if (seen) seen.count += r.count;
    else out.set(key, { ...r });
  }
  return [...out.values()];
}

/** Add up rows that share a source, a stage and the same tags. */
export function mergeTaggedRows(rows: TaggedMatrixRow[]): TaggedMatrixRow[] {
  const out = new Map<string, TaggedMatrixRow>();
  for (const r of rows) {
    const tags = [...r.tags].sort();
    const key = JSON.stringify([r.source, r.stage, tags]);
    const seen = out.get(key);
    if (seen) seen.count += r.count;
    else out.set(key, { ...r, tags });
  }
  return [...out.values()];
}

/**
 * The matrix with some tags removed: a lead carrying any of them is not
 * counted, whatever else it is tagged. Its source keeps its row, at zero if
 * nothing is left.
 */
export function withoutTags(rows: TaggedMatrixRow[], removed: ReadonlySet<string>): MatrixRow[] {
  return mergeMatrixRows(
    rows.map((r) => ({ source: r.source, stage: r.stage, count: r.tags.some((t) => removed.has(t)) ? 0 : r.count })),
  );
}

/** How many leads carry each tag. */
export function tagLeadCounts(rows: TaggedMatrixRow[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const r of rows) for (const t of r.tags) out.set(t, (out.get(t) ?? 0) + r.count);
  return out;
}

/** The grid as drawn, header first and totals last, for a CSV. */
export function matrixTable(rows: MatrixRow[]): (string | number)[][] {
  return [
    ["Source", ...MATRIX_COLUMNS.map((c) => c.label)],
    ...matrixRowIds(rows).map((src) => [matrixRowName(src), ...MATRIX_COLUMNS.map((c) => matrixValue(rows, src, c.id))]),
    ["Total", ...MATRIX_COLUMNS.map((c) => matrixValue(rows, null, c.id))],
  ];
}
