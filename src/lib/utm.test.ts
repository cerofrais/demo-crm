import { describe, expect, it } from "vitest";
import {
  CAMPAIGN_TAGS,
  campaignTag,
  derivedCampaignTag,
  formatUtmNote,
  parseUtm,
  sourceTag,
  utmTags,
} from "./utm";
import { isSystemTag, mergeLeadTags, slugifyTag } from "./lead-tags";

/** The two campaigns actually running, verbatim, as the inbox has them. */
const CLICK_TO_CALL = "CG_TreWellness_Search_Click_to_Call_2July2026";
const CLICK_TO_WEBSITE = "CG_TreWellness_Search_Click_to_Website_2July2026";

describe("the unreadability this exists to fix", () => {
  it("confirms a verbatim tag is cut to 32 characters of mostly boilerplate", () => {
    // The premise of the whole module. Tagged verbatim, the two campaigns
    // running right now come out as these — not identical, but differing
    // only in the FINAL character, after 31 characters that say nothing but
    // the brand name. Side by side in a filter list they are one chip.
    expect(slugifyTag(CLICK_TO_CALL)).toBe("cg-trewellness-search-click-to-c");
    expect(slugifyTag(CLICK_TO_WEBSITE)).toBe("cg-trewellness-search-click-to-w");
    expect(slugifyTag(CLICK_TO_CALL).slice(0, 31)).toBe(
      slugifyTag(CLICK_TO_WEBSITE).slice(0, 31),
    );
  });

  it("gives them distinct canonical tags", () => {
    expect(campaignTag(CLICK_TO_CALL)).toBe("google-click-to-call");
    expect(campaignTag(CLICK_TO_WEBSITE)).toBe("google-click-to-website");
  });

  it("matches the campaign case-insensitively", () => {
    // Google Ads reports the campaign with whatever case it was created in,
    // and the form email relays it untouched.
    expect(campaignTag(CLICK_TO_CALL.toLowerCase())).toBe("google-click-to-call");
    expect(campaignTag(CLICK_TO_CALL.toUpperCase())).toBe("google-click-to-call");
    expect(campaignTag(`  ${CLICK_TO_CALL}  `)).toBe("google-click-to-call");
  });

  it("keeps every canonical tag inside the tag length limit", () => {
    for (const [raw, tag] of Object.entries(CAMPAIGN_TAGS)) {
      expect(slugifyTag(tag), raw).toBe(tag);
    }
  });
});

describe("parseUtm", () => {
  it("reads the parameters off a real submitted URL", () => {
    const utm = parseUtm(
      `https://trewellness.in/contact/?utm_source=Google&utm_medium=search&utm_campaign=${CLICK_TO_CALL}`,
    );
    expect(utm).toEqual({
      source: "Google",
      medium: "search",
      campaign: CLICK_TO_CALL,
      content: null,
      term: null,
      gclid: null,
    });
  });

  it("returns null for an untracked page", () => {
    expect(parseUtm("https://trewellness.in/contact/")).toBeNull();
    expect(parseUtm("https://trewellness.in/contact/?ref=nav")).toBeNull();
    expect(parseUtm(null)).toBeNull();
    expect(parseUtm("")).toBeNull();
  });

  it("strips a fragment glued onto the last parameter", () => {
    // Real value from the inbox: utm_source=chatgpt.com#gid=0>, where the
    // fragment and a mailto wrapper's bracket both rode along. Untouched it
    // becomes its own tag for a source we already know.
    const utm = parseUtm("https://trewellness.in/?utm_source=chatgpt.com#gid=0>");
    expect(utm?.source).toBe("chatgpt.com");
  });

  it("strips trailing punctuation from a URL lifted out of prose", () => {
    // "(see https://trewellness.in/?utm_medium=email)." — three spellings of
    // utm_medium=email were in the inbox: "email", "email)" and "email).".
    expect(parseUtm("https://trewellness.in/?utm_medium=email)")?.medium).toBe("email");
    expect(parseUtm("https://trewellness.in/?utm_medium=email).")?.medium).toBe("email");
    expect(parseUtm("https://trewellness.in/?utm_medium=email")?.medium).toBe("email");
  });

  it("decodes percent- and plus-encoded values", () => {
    const utm = parseUtm("https://trewellness.in/?utm_campaign=Summer%20Detox+2026");
    expect(utm?.campaign).toBe("Summer Detox 2026");
  });

  it("survives a truncated or malformed URL rather than throwing", () => {
    // These come out of an email body and are often wrapped mid-query. new
    // URL() throws on all of them; the parameters are plainly readable.
    expect(parseUtm("trewellness.in?utm_source=ig")?.source).toBe("ig");
    expect(parseUtm("?utm_source=ig&utm_campaign=%E0%A4")?.source).toBe("ig");
    expect(() => parseUtm("https://?utm_source=%")).not.toThrow();
  });

  it("picks up a gclid with no utm_ parameters at all", () => {
    const utm = parseUtm("https://trewellness.in/?gclid=EAIaIQobChMI123");
    expect(utm?.gclid).toBe("EAIaIQobChMI123");
    expect(utm?.campaign).toBeNull();
  });
});

describe("derivedCampaignTag — a campaign nobody has mapped yet", () => {
  it("drops the brand and the date, keeping what distinguishes it", () => {
    expect(derivedCampaignTag("CG_TreWellness_Search_Click_to_Call_2July2026")).toBe(
      "search-click-to-call",
    );
    expect(derivedCampaignTag("CG_TreWellness_Search_Click_to_Website_2July2026")).toBe(
      "search-click-to-website",
    );
  });

  it("keeps two long campaigns apart once truncation bites", () => {
    const a = derivedCampaignTag("Performance Max Hyderabad Wellness Retreat Enquiries January");
    const b = derivedCampaignTag("Performance Max Hyderabad Wellness Retreat Enquiries February");
    expect(a).not.toBe(b);
    expect(a!.length).toBeLessThanOrEqual(32);
    expect(b!.length).toBeLessThanOrEqual(32);
  });

  it("is stable for the same input", () => {
    const raw = "Performance Max Hyderabad Wellness Retreat Enquiries January";
    expect(derivedCampaignTag(raw)).toBe(derivedCampaignTag(raw));
  });

  it("gives nothing for a campaign that is all boilerplate", () => {
    expect(derivedCampaignTag("CG_TreWellness_2026")).toBeNull();
    expect(derivedCampaignTag("___")).toBeNull();
  });

  it("prefers the map over the derivation", () => {
    // Belt and braces: the derived tag for the live pair is distinct too, but
    // the readable label is the one marketing recognises.
    expect(campaignTag(CLICK_TO_CALL)).not.toBe(derivedCampaignTag(CLICK_TO_CALL));
  });
});

describe("sourceTag", () => {
  it("canonicalizes the Instagram link in bio", () => {
    // utm_source=ig is by volume our largest tracked source.
    expect(sourceTag("ig")).toBe("instagram");
    expect(sourceTag("Instagram")).toBe("instagram");
    expect(sourceTag("instagram.com")).toBe("instagram");
  });

  it("folds the spellings of one source together", () => {
    expect(sourceTag("x")).toBe(sourceTag("twitter"));
    expect(sourceTag("chatgpt.com")).toBe("chatgpt");
  });

  it("refuses a phone number sliced out of an adjacent field", () => {
    // Real values from the inbox: utm_source=9055414, utm_source=9054145.
    // A tag vocabulary filling up with phone numbers is worse than no tag.
    expect(sourceTag("9055414")).toBeNull();
    expect(sourceTag("9054145")).toBeNull();
  });

  it("admits an unmapped source that looks like a name", () => {
    expect(sourceTag("newsletter")).toBe("newsletter");
  });

  it("refuses an unmapped source too long to read as a chip", () => {
    expect(sourceTag("a-very-long-utm-source-nobody-would-ever-type")).toBeNull();
  });
});

describe("utmTags", () => {
  it("tags the campaign, not the campaign AND its source", () => {
    // "google-click-to-call" already says it came from Google; both chips on
    // one card is noise.
    const utm = parseUtm(
      `https://trewellness.in/?utm_source=Google&utm_medium=search&utm_campaign=${CLICK_TO_CALL}`,
    );
    expect(utmTags(utm)).toEqual(["google-click-to-call"]);
  });

  it("falls back to the source when there is no campaign", () => {
    const utm = parseUtm("https://trewellness.in/?utm_source=ig&utm_medium=social&utm_content=link_in_bio");
    expect(utmTags(utm)).toEqual(["instagram"]);
  });

  it("tags an auto-tagged Google Ads click so it does not read as organic", () => {
    const utm = parseUtm("https://trewellness.in/?gclid=EAIaIQobChMI123");
    expect(utmTags(utm)).toEqual(["google-ads"]);
  });

  it("gives nothing for an untracked page", () => {
    expect(utmTags(null)).toEqual([]);
    expect(utmTags(parseUtm("https://trewellness.in/contact/"))).toEqual([]);
  });

  it("gives nothing when the only tracking present is unusable", () => {
    const utm = parseUtm("https://trewellness.in/?utm_source=9055414");
    expect(utmTags(utm)).toEqual([]);
  });

  it("emits CUSTOM tags, so a lead's next save does not wipe them", () => {
    // The trap this avoids: a "campaign:" prefix makes it a system tag, and
    // mergeLeadTags recomputes those from the lead's own columns. A UTM tag
    // is derived from an email long since filed, so prefixed it would vanish
    // the next time anybody touched the card.
    for (const tag of ["google-click-to-call", "instagram", "google-ads"]) {
      expect(isSystemTag(tag), tag).toBe(false);
    }
    const merged = mergeLeadTags(
      ["source:website_form", "google-click-to-call"],
      { phone: "+919876543210" },
      { source: "website_form" },
    );
    expect(merged).toContain("google-click-to-call");
  });
});

describe("formatUtmNote — the verbatim half", () => {
  it("keeps the campaign string uncut, which the tag cannot", () => {
    const utm = parseUtm(
      `https://trewellness.in/?utm_source=Google&utm_medium=search&utm_campaign=${CLICK_TO_WEBSITE}`,
    );
    const note = formatUtmNote(utm)!;
    // The exact string Google was given — what reconciling spend needs.
    expect(note).toContain(CLICK_TO_WEBSITE);
    expect(note).toBe(`Campaign: ${CLICK_TO_WEBSITE} (Google / search)`);
  });

  it("names the traffic source when there is no campaign", () => {
    const utm = parseUtm("https://trewellness.in/?utm_source=ig&utm_medium=social&utm_content=link_in_bio");
    expect(formatUtmNote(utm)).toBe("Traffic source: ig (social / link_in_bio)");
  });

  it("says so when all we have is an auto-tagged click", () => {
    const utm = parseUtm("https://trewellness.in/?gclid=EAIaIQobChMI123");
    expect(formatUtmNote(utm)).toBe(
      "Traffic source: Google Ads (auto-tagged click, no utm_campaign)",
    );
  });

  it("writes nothing for an untracked page", () => {
    expect(formatUtmNote(null)).toBeNull();
    expect(formatUtmNote(parseUtm("https://trewellness.in/contact/"))).toBeNull();
  });
});
