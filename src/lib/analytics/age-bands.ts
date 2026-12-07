/**
 * Age, as analytics counts it.
 *
 * Visits carry the age written on the guest list for that visit (see
 * query-visits.ts).
 *
 * For leads it comes from the guest card and nothing else: the date of birth,
 * or, where that is missing or cannot be believed, the age a pre-arrival form
 * stated (Guest.formAge), moved on by the whole years since. The screening
 * forms themselves are health records: encrypted, behind health.view, and not
 * something a sales dashboard gets to open. Only what intake has already copied
 * to the card is counted.
 *
 * A lead's age is the guest's age TODAY, the same as the lead card and the
 * guest list show, using the same arithmetic as ageFromDob in lib/age.ts.
 */
import { PLAUSIBLE_AGE_MAX, PLAUSIBLE_AGE_MIN, UNKNOWN } from "./schema";

/** ageFromDob's year. query-leads.ts uses the same number in SQL. */
export const SECONDS_PER_YEAR = 365.25 * 24 * 3600;

export interface AgeBand {
  /** Stable within one set of breakpoints: "age0", "age1", … youngest first. */
  key: string;
  label: string;
  /** Inclusive. */
  min: number;
  /** Inclusive. */
  max: number;
}

/** `youngest` is where the first band starts: the data source's own floor. */
export function ageBands(breakpoints: readonly number[], youngest: number = PLAUSIBLE_AGE_MIN): AgeBand[] {
  const starts = [youngest, ...breakpoints];
  return starts.map((min, i) => {
    const next = starts[i + 1];
    const max = next === undefined ? PLAUSIBLE_AGE_MAX : next - 1;
    const label =
      i === 0 ? `Under ${next}` : next === undefined ? `${min}+` : min === max ? `${min}` : `${min}–${max}`;
    return { key: `age${i}`, label, min, max };
  });
}

export type AgeStatus = "known" | "missing" | "implausible";

/** What a pre-arrival form said about age, as the guest card holds it. */
export interface StatedAge {
  formAge?: number | null;
  formAgeOn?: Date | null;
}

export function ageStatus(
  dob: Date | null | undefined,
  now: Date,
  stated: StatedAge = {},
): { status: AgeStatus; age: number | null } {
  const yearsSince = (d: Date) => (now.getTime() - d.getTime()) / (SECONDS_PER_YEAR * 1000);
  const born = dob && !Number.isNaN(dob.getTime()) ? Math.floor(yearsSince(dob)) : null;
  const said = stated.formAge && stated.formAgeOn ? stated.formAge + Math.trunc(yearsSince(stated.formAgeOn)) : null;
  const written = [born, said].filter((a): a is number => a !== null);
  const age = written.find((a) => a >= PLAUSIBLE_AGE_MIN && a <= PLAUSIBLE_AGE_MAX);
  if (age !== undefined) return { status: "known", age };
  return { status: written.length ? "implausible" : "missing", age: null };
}

/** The band an age falls in; UNKNOWN for no usable age. */
export function ageBandKey(age: number | null, breakpoints: readonly number[]): string {
  if (age == null || age < PLAUSIBLE_AGE_MIN || age > PLAUSIBLE_AGE_MAX) return UNKNOWN;
  return `age${breakpoints.filter((b) => age >= b).length}`;
}

/** "25, 35, 45" → [25, 35, 45]. Null when any piece is not a whole number. */
export function parseBreakpoints(text: string): number[] | null {
  const parts = text.split(/[\s,;]+/).filter(Boolean);
  if (parts.some((p) => !/^\d{1,3}$/.test(p))) return null;
  return parts.map(Number);
}

/** The splits already used elsewhere in the CRM, so a dashboard can be made
 *  to agree with whichever screen the reader is comparing it with. */
export const AGE_BAND_PRESETS: { id: string; label: string; breakpoints: number[] }[] = [
  { id: "decades", label: "Ten-year bands", breakpoints: [25, 35, 45, 55, 65] },
  { id: "lead_tags", label: "Same as lead tags", breakpoints: [25, 40, 60] },
  { id: "guest_list", label: "Same as guest list", breakpoints: [35, 50] },
];
