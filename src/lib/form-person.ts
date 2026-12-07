/**
 * What a form says about a person, as it goes onto their card. Every path that
 * saves a gender puts it through cardGender, so the lead filter and the
 * Mr/Ms on messages can rely on "male" and "female". Client-safe.
 */
import { canonicalGender } from "./shared-contact";

export interface FormPerson {
  gender: string | null;
  /** ISO yyyy-mm-dd. */
  dateOfBirth: string | null;
  statedAge?: number | null;
}

export interface CardFields {
  gender: string | null;
  dateOfBirth: Date | null;
  formAge: number | null;
  formAgeOn: Date | null;
}

/** "M", "F", "Female." and the like, as the word the card keeps. */
export function cardGender(raw: string | null | undefined): "male" | "female" | "other" | undefined {
  const word = (raw ?? "").trim().toLowerCase().split(/[\s,/(]+/)[0]?.replace(/\.$/, "") ?? "";
  return canonicalGender(word) ?? (word === "other" ? "other" : undefined);
}

/** Misspellings found on cards in December 2026, each checked by name. Only for
 *  tidying what is already stored: new input is never guessed at. */
const STORED_TYPOS: Record<string, "male" | "female"> = {
  make: "male",
  femala: "female",
  femsle: "female",
  femaly: "female",
  femame: "female",
  fenale: "female",
  femail: "female",
  females: "female",
};

/** What a stored gender should read as. Null: blank. Undefined: leave it for a person. */
export function tidyGender(stored: string): "male" | "female" | "other" | null | undefined {
  if (!stored.trim()) return null;
  return cardGender(stored) ?? STORED_TYPOS[stored.trim().toLowerCase()];
}

/**
 * The age a form stated, and the day it said so. Kept apart from the date of
 * birth: an age is never turned into an invented birthday. `on` is null for an
 * old form whose date is not known, which then says nothing about age.
 */
export function statedAgeData(person: FormPerson, on: Date | null): { formAge?: number; formAgeOn?: Date } {
  if (!person.statedAge || !on) return {};
  return { formAge: person.statedAge, formAgeOn: new Date(`${on.toISOString().slice(0, 10)}T00:00:00.000Z`) };
}

/** What a form adds to a card: only what the card does not already say. A newer
 *  form's age replaces an older one's. */
export function formFill(card: CardFields, person: FormPerson, on: Date | null): Partial<CardFields> {
  const gender = card.gender ? undefined : cardGender(person.gender);
  const stated = statedAgeData(person, on);
  return {
    ...(gender ? { gender } : {}),
    ...(!card.dateOfBirth && person.dateOfBirth ? { dateOfBirth: new Date(person.dateOfBirth) } : {}),
    ...(stated.formAgeOn && (!card.formAgeOn || card.formAgeOn < stated.formAgeOn) ? stated : {}),
  };
}
