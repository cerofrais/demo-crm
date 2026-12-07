import { slugifyTag } from "./lead-tags";

/**
 * Campaign tracking read off the URL a web lead submitted their form from.
 *
 * The site's form notification carries a "Page URL" line, which the parser
 * already keeps (see website-form-parser.ts) and writes into intake notes as
 * "Submitted via: …". Nothing ever READ it, so a lead that cost money to
 * acquire through a Google Search ad was indistinguishable on the board from
 * one that wandered in off an organic search — the evidence was sitting in
 * the notes, 200 characters into a query string.
 *
 * Two deliberate choices here, both of them the answer to a real failure:
 *
 *  • The tag is a SHORT CANONICAL label, not the campaign string itself.
 *    slugifyTag caps a tag at 32 characters, and the two campaigns actually
 *    running — CG_TreWellness_Search_Click_to_Call_2July2026 and
 *    CG_TreWellness_Search_Click_to_Website_2July2026 — come out as
 *    "cg-trewellness-search-click-to-c" and "cg-trewellness-search-click-to-w".
 *    Distinct, but only in the last character, after 31 characters that say
 *    nothing except whose CRM this is: as chips in a filter list they read as
 *    one tag, and telling the two campaigns apart is the entire point of
 *    tagging them. A campaign name one word longer WOULD collide outright,
 *    which derivedCampaignTag's hash suffix guards against.
 *
 *  • The campaign string is kept VERBATIM in the notes. A tag is for
 *    filtering and has to be short; reconciling spend against the ad
 *    platform needs the exact string Google was given, and a canonical label
 *    is by definition lossy. Both, not either.
 *
 * These are CUSTOM tags, with no "campaign:" prefix, for a mechanical
 * reason: mergeLeadTags recomputes every SYSTEM tag from the lead's own
 * columns on each save and drops the rest, and a UTM tag is derived from an
 * email that has long since been filed. Prefixed, it would be silently wiped
 * the next time anybody touched the card. The same reasoning as
 * MISSED_CALL_TAG, and it is also why this does not write campaignLabel:
 * that column already belongs to the programme landing pages and to the n8n
 * sheet imports, and overloading it would re-route their leads.
 */

export interface UtmParams {
  source: string | null;
  medium: string | null;
  campaign: string | null;
  content: string | null;
  term: string | null;
  /** Google Ads auto-tagging. Present without any utm_* when a campaign was
   *  built with autotagging alone, which is how two of ours arrived. */
  gclid: string | null;
}

/**
 * The canonical tag for each campaign we actually run.
 *
 * Keyed on the lower-cased campaign string. This map is where the judgement
 * lives — "what is this campaign called in one readable chip" is a marketing
 * decision, not something to derive — so a new campaign is one line here.
 * An unmapped one still gets a usable tag from derivedCampaignTag below
 * rather than nothing, so forgetting to add a line loses legibility, never
 * the lead.
 */
export const CAMPAIGN_TAGS: Record<string, string> = {
  cg_trewellness_search_click_to_call_2july2026: "google-click-to-call",
  cg_trewellness_search_click_to_website_2july2026: "google-click-to-website",
};

/**
 * The canonical tag for a traffic source that arrived with no campaign.
 *
 * Mostly the Instagram link in bio, which sends a bare utm_source=ig and is
 * by volume our largest tracked source. Unmapped sources fall through to
 * sourceTag's own rules.
 */
export const SOURCE_TAGS: Record<string, string> = {
  ig: "instagram",
  instagram: "instagram",
  "instagram.com": "instagram",
  fb: "facebook",
  facebook: "facebook",
  "facebook.com": "facebook",
  google: "google-ads",
  "google.com": "google-ads",
  x: "x-twitter",
  twitter: "x-twitter",
  "t.co": "x-twitter",
  "chatgpt.com": "chatgpt",
  chatgpt: "chatgpt",
  linkedin: "linkedin",
  "linkedin.com": "linkedin",
  youtube: "youtube",
  "youtube.com": "youtube",
  whatsapp: "whatsapp-link",
};

/** Tokens carrying no information once you know whose CRM this is. Dropped
 *  when deriving a tag for a campaign that isn't in CAMPAIGN_TAGS. */
const BOILERPLATE_TOKENS = new Set(["cg", "tre", "trewellness", "wellness", "campaign", "ad", "ads"]);

/** "2july2026", "2026", "jul2026", "02-07-2026" — a campaign's date suffix,
 *  which is the least useful 10 characters of a 32-character budget. */
const DATE_TOKEN_RE =
  /^(?:\d{1,4})?(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*(?:\d{2,4})?$|^\d{2,4}$/;

/**
 * Trailing junk picked up when a URL is lifted out of prose or an HTML mail.
 *
 * Real values seen in the inbox: "chatgpt.com#gid=0>" (a fragment plus the
 * closing bracket of a mailto wrapper), "email)" and "email)." from a URL
 * written inside a parenthetical. Left alone, each spelling becomes its own
 * distinct tag for what is one source.
 */
function cleanValue(raw: string | null): string | null {
  if (raw == null) return null;
  const cleaned = raw
    .trim()
    // Anything from a fragment marker on is not part of the parameter.
    .replace(/[#].*$/, "")
    .replace(/[)\].,;:>"'`]+$/, "")
    .trim();
  return cleaned || null;
}

/** Read the utm_* parameters and gclid out of a submitted page URL. Returns
 *  null when the URL carries no tracking at all, which is the common case. */
export function parseUtm(pageUrl: string | null | undefined): UtmParams | null {
  if (!pageUrl) return null;
  // Hand-rolled rather than `new URL()`: these strings come out of an email
  // body and are frequently not valid URLs — truncated, wrapped mid-query,
  // or trailing a bracket — and URL throws on all of it while the parameters
  // we want are plainly readable.
  const query = pageUrl.slice(pageUrl.indexOf("?") + 1);
  if (!pageUrl.includes("?")) return null;

  const get = (key: string): string | null => {
    const m = new RegExp(`[?&]${key}=([^&\\s]*)`, "i").exec(`?${query}`);
    if (!m) return null;
    let value = m[1];
    try {
      value = decodeURIComponent(value.replace(/\+/g, " "));
    } catch {
      // A stray "%" in a truncated URL — keep the raw value rather than
      // dropping a campaign over an encoding error.
    }
    return cleanValue(value);
  };

  const utm: UtmParams = {
    source: get("utm_source"),
    medium: get("utm_medium"),
    campaign: get("utm_campaign"),
    content: get("utm_content"),
    term: get("utm_term"),
    gclid: get("gclid"),
  };

  const tracked = Object.values(utm).some((v) => v != null);
  return tracked ? utm : null;
}

/**
 * A short slug for a campaign that isn't in CAMPAIGN_TAGS.
 *
 * Drops the brand and the date, keeps what actually distinguishes one
 * campaign from another, and — only if the result still has to be cut — ends
 * it with four hex characters of the full string, so two long campaigns
 * sharing a prefix cannot collapse into one tag the way the live pair did.
 */
export function derivedCampaignTag(raw: string): string | null {
  const tokens = raw
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean)
    .filter((t) => !BOILERPLATE_TOKENS.has(t) && !DATE_TOKEN_RE.test(t));
  const base = slugifyTag(tokens.join("-"));
  if (!base) return null;
  // slugifyTag already cut it to 32; if the tokens were longer than that,
  // the cut lost something and the tag needs disambiguating.
  const full = tokens.join("-");
  if (full.length <= 32) return base;
  return `${slugifyTag(full.slice(0, 27))}-${shortHash(raw)}`;
}

/** Four hex characters of a stable, non-cryptographic hash — enough to keep
 *  two truncated campaign names apart, short enough to leave the slug
 *  readable. */
function shortHash(input: string): string {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(16).padStart(8, "0").slice(0, 4);
}

/** The canonical tag for a campaign string: the map if we know it, a derived
 *  short slug otherwise. */
export function campaignTag(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const mapped = CAMPAIGN_TAGS[raw.trim().toLowerCase()];
  if (mapped) return mapped;
  return derivedCampaignTag(raw);
}

/**
 * The canonical tag for a traffic source.
 *
 * Unmapped values are admitted only if they look like the name of something.
 * The inbox has produced utm_source=9055414 and utm_source=9054145 — a phone
 * number sliced out of an adjacent form field by a mis-parse — and a tag
 * vocabulary filling up with phone numbers is worse than no tag.
 */
export function sourceTag(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const key = raw.trim().toLowerCase();
  const mapped = SOURCE_TAGS[key];
  if (mapped) return mapped;
  if (!/[a-z]/.test(key)) return null;
  const slug = slugifyTag(key);
  return slug && slug.length <= 24 ? slug : null;
}

/**
 * The tags a tracked submission earns.
 *
 * At most one of campaign/source, because they answer the same question at
 * different precision: "google-click-to-call" already says it came from
 * Google, and a card carrying both chips is noise. The campaign wins when we
 * have one.
 *
 * A gclid with no utm_* at all is a Google Ads click through auto-tagging —
 * worth `google-ads` on its own, or the lead reads as organic.
 */
export function utmTags(utm: UtmParams | null): string[] {
  if (!utm) return [];
  const campaign = campaignTag(utm.campaign);
  if (campaign) return [campaign];
  const source = sourceTag(utm.source);
  if (source) return [source];
  if (utm.gclid) return ["google-ads"];
  return [];
}

/**
 * The verbatim record for the lead's intake notes.
 *
 * The exact campaign string, unslugified and uncut, because reconciling
 * spend against Google Ads needs the string Google was given and the tag is
 * lossy by design. Source and medium ride along in brackets so the line
 * reads on its own without going back to the URL.
 */
export function formatUtmNote(utm: UtmParams | null): string | null {
  if (!utm) return null;
  const lines: string[] = [];
  if (utm.campaign) {
    const context = [utm.source, utm.medium].filter(Boolean).join(" / ");
    lines.push(`Campaign: ${utm.campaign}${context ? ` (${context})` : ""}`);
  } else if (utm.source) {
    const context = [utm.medium, utm.content].filter(Boolean).join(" / ");
    lines.push(`Traffic source: ${utm.source}${context ? ` (${context})` : ""}`);
  } else if (utm.gclid) {
    lines.push("Traffic source: Google Ads (auto-tagged click, no utm_campaign)");
  }
  return lines.length ? lines.join("\n") : null;
}
