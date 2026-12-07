/**
 * Gender and age for a Visit History row. Client-safe.
 *
 * Gender comes from the title the guest list writes before a name (Mr, Mrs,
 * Ms). Age is worked out from the linked card's date of birth, as of the
 * arrival, with the age written on the list as the fallback, and after that
 * the age the guest stated on their pre-arrival form.
 */
import { canonicalGender, samePerson } from "./shared-contact";

export type Gender = "male" | "female";

/** A title at the start of a name, possibly after "Dr." or the like. */
const TITLE = /^\s*(?:(?:dr|prof|col|capt|maj)(?![a-z])\.?\s*)*(mr|mister|master|mrs|ms|miss)(?![a-z])/i;

export function genderFromTitle(name: string): Gender | null {
  const title = name.match(TITLE)?.[1].toLowerCase();
  if (!title) return null;
  return title === "mr" || title === "mister" || title === "master" ? "male" : "female";
}

export interface CardPerson {
  fullName: string;
  gender: string | null;
  dateOfBirth: Date | null;
  formAge?: number | null;
  formAgeOn?: Date | null;
}

const plausible = (age: number) => (age >= 5 && age <= 110 ? age : null);

/** A form's stated age, moved by the whole years between the form and the day. */
function ageFromStated(card: CardPerson, on: Date): number | null {
  if (!card.formAge || !card.formAgeOn) return null;
  return plausible(card.formAge + Math.trunc((on.getTime() - card.formAgeOn.getTime()) / (365.25 * 86_400_000)));
}

/** Completed years between a date of birth and a day. Ages a wellness guest
 *  cannot have mean the date on the card is wrong (often the day a form was
 *  filled in), so they count as not known. */
function ageOn(dateOfBirth: Date, on: Date): number | null {
  const beforeBirthday =
    on.getUTCMonth() < dateOfBirth.getUTCMonth() ||
    (on.getUTCMonth() === dateOfBirth.getUTCMonth() && on.getUTCDate() < dateOfBirth.getUTCDate());
  const age = on.getUTCFullYear() - dateOfBirth.getUTCFullYear() - (beforeBirthday ? 1 : 0);
  return plausible(age);
}

export function visitPerson(
  row: { guestName: string; age: number | null; ageCorrected: boolean; arrivalDate: Date | null },
  card: CardPerson | null | undefined,
  today: Date = new Date(),
): { gender: Gender | null; age: number | null; ageFromBirth: boolean; ageFromForm?: boolean } {
  const titled = genderFromTitle(row.guestName);
  const onCard = canonicalGender(card?.gender);
  // Two people often share a phone, and so a card. Its details are borrowed
  // only where the name fits and the title does not say otherwise.
  const own = card && samePerson(row.guestName, card.fullName) && !(titled && onCard && titled !== onCard) ? card : null;
  const gender = titled ?? (own ? onCard : null);
  const born = !row.ageCorrected && own?.dateOfBirth ? ageOn(own.dateOfBirth, row.arrivalDate ?? today) : null;
  if (born !== null) return { gender, age: born, ageFromBirth: true };
  const stated = row.age === null && own ? ageFromStated(own, row.arrivalDate ?? today) : null;
  return stated !== null ? { gender, age: stated, ageFromBirth: false, ageFromForm: true } : { gender, age: row.age, ageFromBirth: false };
}
