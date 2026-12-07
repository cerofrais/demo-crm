/**
 * Filling cards that are missing a gender or date of birth from the pre-arrival
 * forms already stored on them. Only empty fields are ever filled, and only
 * from a form naming the card's own guest. Anything doubtful is listed for a
 * person to look at instead.
 */
import { cardGender, statedAgeData, type CardFields } from "./form-person";
import { parseFormEmail } from "./medical-form-parser";
import { canonicalGender, plainlySameName } from "./shared-contact";

export interface BackfillCard extends CardFields {
  guestId: string;
  fullName: string;
  forms: { subject: string | null; body: string; sentAt: Date }[];
}

export interface BackfillPlan {
  guestId: string;
  fullName: string;
  fill: Partial<CardFields>;
  /** Why something was left for a person to decide. */
  review: string[];
}

/** How far a date of birth may sit from the age the same form states before a
 *  person should look. Guests round, and miscount, by a few years. */
const AGE_SLACK = 5;

/** Why a date read off a form should not be written without a person looking. */
function doubt(dateOfBirth: string, statedAge: number | null | undefined, sentAt: Date): string | null {
  const age = Math.floor((sentAt.getTime() - Date.parse(dateOfBirth)) / (365.25 * 86_400_000));
  if (age < 12) return `the date of birth ${dateOfBirth} makes them ${age}`;
  if (statedAge && Math.abs(age - statedAge) > AGE_SLACK) return `the date of birth ${dateOfBirth} makes them ${age}, the form says ${statedAge}`;
  return null;
}

export function planBackfill(card: BackfillCard): BackfillPlan {
  const review: string[] = [];
  const fill: Partial<CardFields> = {};
  const forms = [...card.forms]
    .sort((a, b) => b.sentAt.getTime() - a.sentAt.getTime())
    .flatMap((f) => {
      const contact = parseFormEmail(f.subject, f.body)?.contact;
      return contact ? [{ contact, sentAt: f.sentAt }] : [];
    });

  const onCard = canonicalGender(card.gender);
  const own = forms.filter(({ contact }) => {
    if (!plainlySameName(contact.fullName, card.fullName)) {
      review.push(`a form on this card names ${contact.fullName}`);
      return false;
    }
    const onForm = canonicalGender(cardGender(contact.gender));
    if (onCard && onForm && onCard !== onForm) {
      review.push(`a form says ${onForm}, the card says ${onCard}`);
      return false;
    }
    return true;
  });

  const distinct = <T>(values: (T | null | undefined)[]) => [...new Set(values.filter((v): v is T => !!v))];

  if (!card.gender) {
    const genders = distinct(own.map((f) => cardGender(f.contact.gender)));
    if (genders.length === 1) fill.gender = genders[0];
    else if (genders.length > 1) review.push(`the forms disagree on gender: ${genders.join(", ")}`);
  }
  if (!card.dateOfBirth) {
    const dates = distinct(own.map((f) => f.contact.dateOfBirth));
    if (dates.length === 1) {
      const from = own.find((f) => f.contact.dateOfBirth)!;
      const why = doubt(dates[0], from.contact.statedAge, from.sentAt);
      if (why) review.push(why);
      else fill.dateOfBirth = new Date(dates[0]);
    }
    else if (dates.length > 1) review.push(`the forms disagree on date of birth: ${dates.join(", ")}`);
    else {
      const newest = own.find((f) => f.contact.statedAge);
      const stated = newest ? statedAgeData(newest.contact, newest.sentAt) : {};
      if (stated.formAgeOn && (!card.formAgeOn || card.formAgeOn < stated.formAgeOn)) Object.assign(fill, stated);
    }
  }
  return { guestId: card.guestId, fullName: card.fullName, fill, review: [...new Set(review)] };
}
