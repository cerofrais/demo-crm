/**
 * The values the filter pickers offer: the cities, campaigns, tags and staff
 * actually on leads, and the cities, nationalities and occupancies on visits.
 * Server only.
 *
 * Asked as ordinary "grouped by X, all time" widgets, so the keys offered are
 * by construction the keys a filter will match.
 */
import { runWidget } from "./run";
import type { Dataset, Dimension } from "./schema";
import { blankWidget } from "./templates";

export interface FilterOption {
  key: string;
  label: string;
  /** Leads, or visits, carrying the value. */
  count: number;
}

export interface FilterOptions {
  cities: FilterOption[];
  campaigns: FilterOption[];
  tags: FilterOption[];
  staff: FilterOption[];
  visitCities: FilterOption[];
  nationalities: FilterOption[];
  occupancies: FilterOption[];
}

/** Beyond this the list is biggest-first, so only one-off spellings are cut. */
const MAX_OPTIONS = 500;

async function optionsFor(dataset: Dataset, dim: Dimension): Promise<FilterOption[]> {
  const result = await runWidget(
    {
      ...blankWidget("options", dataset),
      title: "options",
      groupBy: dim,
      chart: "table",
      // Offer every value there is, whatever a widget later leaves out.
      includeNonLeads: dataset === "leads",
      includeNoShows: dataset === "visits",
      includeUpcoming: dataset === "visits",
      filters: { date: { preset: "all" } },
    },
    { full: true },
  );
  return result.groups
    .filter((g) => g.kind === "value")
    .slice(0, MAX_OPTIONS)
    .map((g) => ({ key: g.key, label: g.label, count: g.total.records }));
}

export async function loadFilterOptions(): Promise<FilterOptions> {
  // One at a time: this shares the database with the live CRM, and nobody
  // opening a filter list is waiting on the last 100 ms.
  const cities = await optionsFor("leads", "city");
  const campaigns = await optionsFor("leads", "campaign");
  const tags = await optionsFor("leads", "tag");
  const staff = await optionsFor("leads", "staff");
  const visitCities = await optionsFor("visits", "city");
  const nationalities = await optionsFor("visits", "nationality");
  const occupancies = await optionsFor("visits", "occupancy");
  return { cities, campaigns, tags, staff, visitCities, nationalities, occupancies };
}
