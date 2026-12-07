import { ageFromDob } from "./age";
import { leadSourceKey, leadSourceName } from "./lead-source";

/**
 * Lead tagging — shared (client + server), no DB / node deps.
 *
 * Two kinds of tags live in one flat list on each enquiry:
 *  • SYSTEM tags  — derived from data and re-computed on every save:
 *      age group  →  "age:<25" | "age:25-40" | "age:40-60" | "age:60+"
 *      revisit    →  "revisit"
 *      source     →  "source:facebook" | "source:form:viewing-sample-itinerary" | …
 *  • CUSTOM tags  — free-form slugs added by staff (e.g. "high-intent").
 *
 * System tags use a "category:" prefix so we can recompute them without
 * clobbering custom tags. The UI renders friendly labels via formatTag().
 */

export type TagCategory =
  | "blocked"
  | "age"
  | "revisit"
  | "source"
  | "campaign"
  | "foreign"
  | "whatsapp"
  | "custom";

// "p:" is retired — see LEGACY_PREFERRED_DATE_PREFIX. It stays listed so a
// leftover "p:2026-10-02" still counts as a system tag: mergeLeadTags drops
// it on the lead's next save, and the free-text tag input refuses to re-add
// it, which is what "remove the tag" has to mean for rows already carrying
// one.
const SYSTEM_PREFIXES = ["age:", "source:", "campaign:", "wa:", "p:"];

/**
 * Which of our WhatsApp numbers a conversation with this guest actually
 * happened on — "wa:918712623060". Guest-level (a WhatsApp thread is keyed by
 * phone, not by lead), applied wherever a message is stored, and a guest can
 * carry none, one, or several.
 *
 * Keyed on the NUMBER, never on Evolution's instanceName: a QR-paired line
 * gets a fresh instanceName every time it is re-paired, and the …60 line alone
 * has been through four of them — instance-keyed tags would show one guest
 * four chips for a single phone. It also cannot be keyed on the number's
 * label, which an admin can rename out from under existing tags.
 */
export const WHATSAPP_TAG_PREFIX = "wa:";

/** Is this one of the WhatsApp-number tags? */
export function isWhatsAppTag(value: string): boolean {
  return value.startsWith(WHATSAPP_TAG_PREFIX);
}

/** "+918712623060" -> "wa:918712623060". Null for a number we can't identify. */
export function whatsAppNumberTag(e164: string | null | undefined): string | null {
  const digits = (e164 ?? "").replace(/\D/g, "");
  return digits ? `${WHATSAPP_TAG_PREFIX}${digits}` : null;
}

/**
 * RETIRED — the check-in date the lead asked for used to be minted as a tag
 * ("p:2026-10-02", shown as "P:2026-10-02") so the board could be filtered by
 * arrival week.
 *
 * It is no longer written. One tag per distinct date meant the tag filter and
 * the guest search filled up with hundreds of single-lead chips, which buried
 * the tags staff actually pick from; the date is still on the lead itself
 * (Enquiry.preferredCheckIn) and still filterable through the date fields.
 *
 * The prefix is kept only so leftovers are recognised and cleaned up — see
 * SYSTEM_PREFIXES. Nothing produces a new one.
 */
export const LEGACY_PREFERRED_DATE_PREFIX = "p:";

/** Is this a leftover from the retired preferred-check-in tag? */
export function isLegacyPreferredDateTag(value: string): boolean {
  return value.startsWith(LEGACY_PREFERRED_DATE_PREFIX);
}

// "blocked" is Guest-only (set via block/unblock, see tags-service.ts) —
// listed here alongside the Enquiry system tags since isSystemTag/formatTag/
// sortTags are shared between both. Never editable through the free-text
// tag input either way.
export function isSystemTag(value: string): boolean {
  return (
    value === "revisit" ||
    value === "foreign" ||
    value === "blocked" ||
    SYSTEM_PREFIXES.some((p) => value.startsWith(p))
  );
}

export function tagCategory(value: string): TagCategory {
  if (value === "blocked") return "blocked";
  if (value === "revisit") return "revisit";
  if (value === "foreign") return "foreign";
  if (value.startsWith("age:")) return "age";
  if (value.startsWith("source:")) return "source";
  if (value.startsWith("campaign:")) return "campaign";
  if (value.startsWith(WHATSAPP_TAG_PREFIX)) return "whatsapp";
  return "custom";
}

/**
 * The package a guest asked about on the enquiry form ("Package Preference:
 * Mini Detox" → "mini-detox").
 *
 * A PLAIN custom slug, deliberately un-namespaced. Staff had already been
 * tagging leads "mini-detox" / "wellness-experience" / "major-detox" by hand
 * long before this was automated, so minting a parallel "package:mini-detox"
 * put two identically-labelled chips in the tag picker for the same thing.
 * Using the slug staff already use means the automation and a human land on
 * one shared tag, which is also what makes filtering by it work.
 */
export function packageTag(preference: string): string | null {
  return slugifyTag(preference) || null;
}

/** Normalise a user-entered custom tag into a safe slug. */
export function slugifyTag(input: string): string {
  return input
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 32);
}

/** The tag a lead gets when its guest also sends a form it was not opened by. */
export function alsoFormTag(formId: string): string {
  return slugifyTag(`also ${formId}`);
}

function ageBucket(age: number | null): string | null {
  if (age == null) return null;
  if (age < 25) return "age:<25";
  if (age < 40) return "age:25-40";
  if (age < 60) return "age:40-60";
  return "age:60+";
}

interface GuestLike {
  dateOfBirth?: Date | string | null;
  phone?: string | null;
}
interface EnquiryLike {
  source?: string | null;
  /** Select it wherever `source` is selected, or a website lead's form is
   *  dropped from its source tag. */
  websiteForm?: string | null;
  isReturningFlag?: boolean;
  campaignLabel?: string | null;
}

/**
 * System tags an assignment rule can usefully be keyed on.
 *
 * Deliberately NOT every system tag. `source:*` and `campaign:*` are left out
 * because each already has its own section on the Lead Assignment screen, and
 * tag rules run BEFORE the channel defaults — offering both would let a tag
 * rule silently shadow the channel rule sitting right above it.
 *
 * What is left has no other home: a foreign phone number, a returning guest,
 * an age band. `foreign` in particular is the reason this list exists — it is
 * computed from the guest's phone and never appears in the Tag table, so the
 * rule picker could not offer it and an admin invented "foreign-guest"
 * instead, which matched nothing at all.
 */
export const ROUTABLE_SYSTEM_TAGS = [
  "foreign",
  "revisit",
  "age:<25",
  "age:25-40",
  "age:40-60",
  "age:60+",
] as const;

/** The system tags a lead should currently have. */
export function computeSystemTags(guest: GuestLike, enquiry: EnquiryLike): string[] {
  const out: string[] = [];
  const age = ageBucket(ageFromDob(guest.dateOfBirth ?? null));
  if (age) out.push(age);
  // The lead's own flag — whether the guest had stayed before THIS lead
  // began (see guest-visits.ts). Not the guest's current state: their first
  // booking must not tag the lead that booked it as a revisit.
  if (enquiry.isReturningFlag) out.push("revisit");
  if (enquiry.source) out.push(`source:${leadSourceKey({ source: enquiry.source, websiteForm: enquiry.websiteForm })}`);
  if (enquiry.campaignLabel) {
    const slug = slugifyTag(enquiry.campaignLabel);
    if (slug) out.push(`campaign:${slug}`);
  }
  // Has a phone number, and it isn't Indian — a no-phone lead (email-only)
  // isn't "foreign", it's just unknown, so this only fires when there's a
  // number to actually judge.
  if (guest.phone && !guest.phone.startsWith("+91")) out.push("foreign");
  return out;
}

/**
 * Merge persisted tags with freshly computed system tags:
 * keep all CUSTOM tags, drop stale system tags, add current system tags.
 * System tags come first for stable, readable ordering.
 */
export function mergeLeadTags(
  persisted: string[] | undefined,
  guest: GuestLike,
  enquiry: EnquiryLike,
): string[] {
  const custom = (persisted ?? []).filter((t) => !isSystemTag(t));
  const system = computeSystemTags(guest, enquiry);
  return Array.from(new Set([...system, ...custom]));
}

/**
 * The tags a lead's card shows: its own, with current system tags, plus the
 * guest's WhatsApp-number tags.
 */
export function cardTags(
  persisted: string[] | undefined,
  guest: GuestLike & { tags: string[] },
  enquiry: EnquiryLike,
): string[] {
  return sortTags([...new Set([...mergeLeadTags(persisted, guest, enquiry), ...guest.tags.filter(isWhatsAppTag)])]);
}

// ---------------------------------------------------------------------------
// Display
// ---------------------------------------------------------------------------
const AGE_LABELS: Record<string, string> = {
  "<25": "Under 25",
  "25-40": "25–40",
  "40-60": "40–60",
  "60+": "60+",
};

export interface FormattedTag {
  value: string;
  label: string;
  category: TagCategory;
  className: string;
}

const CATEGORY_CLASS: Record<TagCategory, string> = {
  blocked: "bg-red-600 text-white",
  age: "bg-amber-100 text-amber-800",
  revisit: "bg-brand-100 text-brand-700",
  source: "bg-sky-100 text-sky-700",
  campaign: "bg-indigo-100 text-indigo-800",
  foreign: "bg-rose-100 text-rose-700",
  whatsapp: "bg-emerald-100 text-emerald-800",
  custom: "bg-violet-100 text-violet-700",
};

/** "high-intent" / a campaign slug -> "High Intent" */
function titleCaseSlug(slug: string): string {
  return slug
    .split("-")
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(" ");
}

export function formatTag(value: string): FormattedTag {
  const category = tagCategory(value);
  let label = value;
  if (category === "blocked") label = "Blocked";
  else if (category === "age") label = AGE_LABELS[value.slice(4)] ?? value.slice(4);
  else if (category === "revisit") label = "Revisit";
  else if (category === "foreign") label = "Foreign";
  else if (category === "source") {
    label = leadSourceName(value.slice(7));
  } else if (category === "campaign") {
    label = titleCaseSlug(value.slice(9));
  } else if (category === "whatsapp") {
    // Country code dropped for legibility in a chip — staff refer to these
    // lines by their last digits ("the 60 number"), and every number on this
    // deployment is +91. A non-Indian number keeps its digits in full rather
    // than having an unknown-length prefix guessed off it.
    const digits = value.slice(WHATSAPP_TAG_PREFIX.length);
    const national = digits.length === 12 && digits.startsWith("91") ? digits.slice(2) : digits;
    label = `WA ${national}`;
  } else {
    label = titleCaseSlug(value);
  }
  return { value, label, category, className: CATEGORY_CLASS[category] };
}

/** Sort tags for display: blocked first (most important to notice), then
 *  age → revisit → source → campaign → custom, alpha within.
 *  Every category must appear here — indexOf returns -1 for a missing one,
 *  which would silently sort it ahead of "blocked". */
export function sortTags(values: string[]): string[] {
  const order: TagCategory[] = [
    "blocked",
    "age",
    "revisit",
    "foreign",
    "source",
    "campaign",
    "whatsapp",
    "custom",
  ];
  return [...values].sort((a, b) => {
    const d = order.indexOf(tagCategory(a)) - order.indexOf(tagCategory(b));
    return d !== 0 ? d : a.localeCompare(b);
  });
}
