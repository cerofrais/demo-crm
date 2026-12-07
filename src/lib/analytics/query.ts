/** A widget description → SQL, for whichever data source it asks. Server only. */
import type { Prisma } from "@prisma/client";
import { leadCoverageFields, leadCoverageQuery, leadDataQuery, leadFilters } from "./query-leads";
import type { ActiveFilter, FieldId } from "./query-shared";
import { visitCoverageFields, visitCoverageQuery, visitDataQuery, visitFilters } from "./query-visits";
import type { Widget } from "./schema";

export { includesNonLeads, utcLiteral, WON_STAGES } from "./query-leads";
export { foldLimit, usesDimension } from "./query-shared";
export type { CoverageRow, DataRow, FieldId } from "./query-shared";
export { countsVisitors } from "./query-visits";

export function activeFilters(w: Widget): ActiveFilter[] {
  return w.dataset === "visits" ? visitFilters(w) : leadFilters(w);
}

export function coverageFields(w: Widget): FieldId[] {
  return w.dataset === "visits" ? visitCoverageFields(w) : leadCoverageFields(w);
}

export function buildDataQuery(w: Widget, now: Date, opts: { full?: boolean } = {}): Prisma.Sql {
  const build = w.dataset === "visits" ? visitDataQuery : leadDataQuery;
  return build(w, now, opts.full ?? false);
}

export function buildCoverageQuery(w: Widget, now: Date): Prisma.Sql {
  return w.dataset === "visits" ? visitCoverageQuery(w, now) : leadCoverageQuery(w, now);
}
