/**
 * Which of trewellness.in's forms a website lead came from. Client-safe.
 *
 * Every website lead is stored with source `website_form`; `Enquiry.websiteForm`
 * holds the form's id beside it, read from the subject of the notification
 * email. Shown, filtered and counted as a source of its own, keyed
 * "form:<id>".
 *
 * A form that is not listed here still gets its own id and name from its
 * subject, so a new landing page needs no code change to be told apart. Listing
 * it adds it to the source dropdowns and fixes its spelling.
 */

interface WebsiteForm {
  id: string;
  name: string;
  /** Other ways the subject spells it, after normalizeName. The site's own
   *  misspellings ("Accomodation", "Theraphy") are among them. */
  aliases?: string[];
}

export const WEBSITE_FORMS: readonly WebsiteForm[] = [
  { id: "viewing-sample-itinerary", name: "Viewing Sample Itinerary" },
  { id: "enquire-now", name: "Enquire Now" },
  { id: "weight-loss-management", name: "Weight Loss Management" },
  { id: "packages", name: "Packages Form" },
  { id: "accommodation", name: "Accommodation Page", aliases: ["accomodation page", "accommodation page", "accomodation"] },
  { id: "contact", name: "Contact Form" },
  { id: "offers", name: "Offers Form" },
  { id: "therapy", name: "Therapy Page", aliases: ["theraphy page", "therapy page", "therapies page", "theraphy", "therapies"] },
  { id: "sleep-restoration", name: "Sleep Restoration" },
  { id: "bridal-campaign", name: "Bridal Campaign" },
  { id: "harmonising-hormones", name: "Harmonising Hormones", aliases: ["womens health harmonising hormones"] },
  { id: "glp-1-supportive-care", name: "GLP-1 Supportive Care", aliases: ["glp 1 supportive care page"] },
  {
    id: "pain-management-sports-recovery",
    name: "Pain Management & Sports Recovery",
    aliases: ["pain management sports recovery", "pain management", "sports recovery"],
  },
];

/** The three shapes the site's notification subjects take. */
const SUBJECT_SHAPES = [
  /^(.+?)\s*[-–]\s*form submission$/i,
  /^(.+?)\s+form\s*[-–]\s*new enquiry$/i,
  /^new\s+(.+?)\s+inquiry\s*[-–]\s*trewellness\.in$/i,
];

function normalizeName(name: string): string {
  return name
    .toLowerCase()
    .replace(/['’]/g, "")
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\band\b/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** The id of the form named by a notification's subject, or null when the
 *  subject is not one. A reply is a conversation, not a submission. */
export function websiteFormFromSubject(subject: string | null | undefined): string | null {
  const cleaned = (subject ?? "")
    // One form's subject carries a zero-width space.
    .replace(/[​-‍﻿]/g, "")
    .replace(/^(?:\s*(?:\[external\]|fwd?\s*:))+/i, "")
    .replace(/\s+/g, " ")
    .trim();
  if (/^re\s*:/i.test(cleaned)) return null;
  for (const shape of SUBJECT_SHAPES) {
    const raw = shape.exec(cleaned)?.[1];
    if (!raw) continue;
    const name = normalizeName(raw);
    // A pre-arrival form, not a website enquiry, though its subject looks like one.
    if (name.startsWith("complimentary doctor consultation")) return null;
    const known = WEBSITE_FORMS.find((f) => normalizeName(f.id) === name || f.aliases?.includes(name));
    if (known) return known.id;
    return name.replace(/ page$/, "").replace(/ /g, "-").slice(0, 48).replace(/-+$/, "") || null;
  }
  return null;
}

export function websiteFormName(id: string): string {
  const known = WEBSITE_FORMS.find((f) => f.id === id);
  if (known) return known.name;
  return id
    .split("-")
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(" ");
}
