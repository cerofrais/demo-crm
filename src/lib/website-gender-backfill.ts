/**
 * Filling cards that have no gender from the website forms already stored on
 * them. The title on the form is taken as submitted. Only an empty gender is
 * ever filled, and only from a form naming the card's own guest: one phone or
 * email often sends the form for more than one person.
 */
import { samePerson } from "./shared-contact";
import { parseLandingPageForm, parseWebsiteFormEmail } from "./website-form-parser";
import { websiteFormFromSubject } from "./website-forms";

export interface GenderCard {
  fullName: string;
  gender: string | null;
  mails: { subject: string | null; body: string; sentAt: Date }[];
}

export type GenderPlan =
  /** The newest titled form naming this guest. */
  | { kind: "fill"; gender: "male" | "female" }
  /** The card already says something else; it is left as it is. */
  | { kind: "differs"; card: string; form: "male" | "female" }
  | { kind: "agrees" }
  /** Titled forms, but all naming somebody else. */
  | { kind: "other_name" }
  | { kind: "no_title" };

export function planWebsiteGender(card: GenderCard): GenderPlan {
  const titled = [...card.mails]
    .sort((a, b) => b.sentAt.getTime() - a.sentAt.getTime())
    .flatMap((m) => {
      if (!websiteFormFromSubject(m.subject)) return [];
      const form = parseLandingPageForm(m.subject, m.body) ?? parseWebsiteFormEmail(m.body);
      return form?.gender ? [{ name: form.fullName, gender: form.gender }] : [];
    });
  if (!titled.length) return { kind: "no_title" };
  const own = titled.find((f) => samePerson(card.fullName, f.name));
  if (!own) return { kind: "other_name" };
  const onCard = card.gender?.trim().toLowerCase();
  if (!onCard) return { kind: "fill", gender: own.gender };
  return onCard === own.gender ? { kind: "agrees" } : { kind: "differs", card: onCard, form: own.gender };
}
