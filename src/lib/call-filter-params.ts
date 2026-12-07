/**
 * The Calls screen's filters, from a query string to a database filter.
 * The call list and the chart above it both read their filters here, so a
 * filter can never apply to one and not the other.
 */
import type { CallDirection, CallStatus } from "@prisma/client";
import type { CallsListFilter } from "./calls";
import { parseTagMatch } from "./tag-match";
import { parseRangeBound } from "./report-range";

export function callFilterFromParams(
  sp: URLSearchParams,
  who: { canSeeAll: boolean; keycloakId: string },
): CallsListFilter {
  const unattended = sp.get("unattended") === "true";
  const from = sp.get("from");
  const to = sp.get("to");
  return {
    direction: (sp.get("direction") as CallDirection | null) ?? undefined,
    status: (sp.get("status") as CallStatus | null) ?? undefined,
    // Only ADMIN/MANAGER see every rep's calls; everyone else sees their own.
    // The unattended (missed, no matching lead) tab is guest-scoped, not
    // rep-scoped — it is one shared queue of unclaimed callers.
    repKeycloakId: unattended ? undefined : who.canSeeAll ? (sp.get("repId") ?? undefined) : who.keycloakId,
    dateFrom: from ? parseRangeBound(from, "start") : undefined,
    dateTo: to ? parseRangeBound(to, "end") : undefined,
    unattendedOnly: unattended,
    tags: sp.get("tags")?.split(",").map((t) => t.trim()).filter(Boolean).slice(0, 30),
    tagMatch: parseTagMatch(sp.get("tagMatch"), "any"),
  };
}
