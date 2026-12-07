/**
 * A lead's source as staff see it: the channel, or for a website lead the form
 * it came from (see website-forms.ts). Client-safe.
 */
import { WEBSITE_FORMS, websiteFormName } from "./website-forms";

const FORM_PREFIX = "form:";

/** The channels offered in source filters. `google_sheets` is left out: the
 *  leads from those sheets are Instagram and Facebook ones. */
export const CHANNEL_NAMES: Record<string, string> = {
  website_form: "Website",
  whatsapp: "WhatsApp",
  instagram: "Instagram",
  facebook: "Facebook",
  referral: "Referral",
  walk_in: "Walk-in",
  phone: "Phone",
  email: "Email",
  pre_arrival: "Pre-arrival",
  complimentary: "Complimentary DC Form",
  add_on: "Add-on",
  google_search: "Google Search",
  other: "Other",
};

export const formSourceKey = (formId: string) => `${FORM_PREFIX}${formId}`;

/** The form id in a "form:<id>" key, or null when the key is a channel. */
export function formIdOfKey(key: string): string | null {
  return key.startsWith(FORM_PREFIX) ? key.slice(FORM_PREFIX.length) : null;
}

export function leadSourceKey(lead: { source: string; websiteForm?: string | null }): string {
  return lead.source === "website_form" && lead.websiteForm ? formSourceKey(lead.websiteForm) : lead.source;
}

export function leadSourceName(key: string): string {
  const form = formIdOfKey(key);
  return form ? websiteFormName(form) : (CHANNEL_NAMES[key] ?? key);
}

export function leadSourceLabel(lead: { source: string; websiteForm?: string | null }): string {
  return leadSourceName(leadSourceKey(lead));
}

/** The Enquiry columns a source filter's value stands for. "website_form" is
 *  every website lead, whichever form. */
export function sourceWhere<S extends string = string>(value: string): { source: S; websiteForm?: string } {
  const form = formIdOfKey(value);
  return form ? { source: "website_form" as S, websiteForm: form } : { source: value as S };
}

/** The Enquiry columns for a source staff pick on a lead, or null for a key
 *  that cannot be picked. "website_form" is a website lead with no form. */
export function parseSourceKey(key: string): { source: string; websiteForm: string | null } | null {
  const form = formIdOfKey(key);
  if (form !== null) return /^[a-z0-9-]{1,48}$/.test(form) ? { source: "website_form", websiteForm: form } : null;
  return Object.hasOwn(CHANNEL_NAMES, key) ? { source: key, websiteForm: null } : null;
}

export const FORM_SOURCE_OPTIONS: readonly (readonly [string, string])[] = WEBSITE_FORMS.map(
  (f) => [formSourceKey(f.id), f.name] as const,
);
