/**
 * Free-text values (city, campaign, lost reason) as analytics groups them:
 * spacing, capitals and a trailing full stop don't make a different city, and
 * "NA" or "-" is not a city at all. query-shared.ts does the same in SQL; this is
 * the copy applied to filter values, and the two are tested against each other.
 * Spellings are NOT merged — "Hyd" and "Hyderabad" stay separate, because
 * guessing which abbreviations mean what would silently move people around.
 */

/** Things typed into a box to get past it. Compared in lower case. */
export const PLACEHOLDER_VALUES = [
  "na",
  "n/a",
  "n.a",
  "nil",
  "none",
  "null",
  "undefined",
  "unknown",
  "not provided",
  "not available",
  "not specified",
  "-",
  "--",
  "?",
];

export function normalizeValue(raw: string | null | undefined): string | null {
  const v = (raw ?? "")
    .replace(/\s+/g, " ")
    .replace(/^ +| +$/g, "")
    .replace(/[ ,.;]+$/, "")
    .toLowerCase();
  if (!v || PLACEHOLDER_VALUES.includes(v)) return null;
  return v;
}

/** A "city" of only digits and punctuation is a PIN code or a phone number
 *  that landed in the wrong box. Both query builders use this pattern. */
export const NOT_A_CITY_PATTERN = "^[0-9 +().,/#_-]+$";

/**
 * Nationality is typed freely, as a country or as an adjective. Only variants
 * that can mean nothing else are folded together; anything not listed
 * (including "NRI", which is not a nationality) is grouped as typed. Full stops
 * are ignored when matching, so "U.S.A." is "usa". query-visits.ts builds its
 * SQL from this same list.
 */
export const NATIONALITIES: { key: string; label: string; aliases: string[] }[] = [
  { key: "india", label: "India", aliases: ["india", "indian"] },
  {
    key: "united states",
    label: "United States",
    aliases: ["united states", "united states of america", "usa", "us", "america", "american"],
  },
  {
    key: "united kingdom",
    label: "United Kingdom",
    aliases: ["united kingdom", "uk", "british", "britain", "great britain", "england", "english"],
  },
  { key: "uae", label: "UAE", aliases: ["uae", "united arab emirates", "emirati"] },
  { key: "australia", label: "Australia", aliases: ["australia", "australian"] },
  { key: "canada", label: "Canada", aliases: ["canada", "canadian"] },
  { key: "germany", label: "Germany", aliases: ["germany", "german"] },
  { key: "france", label: "France", aliases: ["france", "french"] },
  { key: "russia", label: "Russia", aliases: ["russia", "russian"] },
  { key: "singapore", label: "Singapore", aliases: ["singapore", "singaporean"] },
];

export function nationalityKey(raw: string | null | undefined): string | null {
  const value = normalizeValue(raw);
  if (!value) return null;
  const bare = value.replace(/\./g, "");
  return NATIONALITIES.find((n) => n.aliases.includes(bare))?.key ?? value;
}
