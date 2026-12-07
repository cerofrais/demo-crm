import { describe, expect, it } from "vitest";
import { CHANNEL_NAMES, leadSourceName, parseSourceKey } from "./lead-source";
import { formatTag, mergeLeadTags } from "./lead-tags";
import { updateEnquirySchema } from "./validation";

describe("a source staff put on a lead", () => {
  it("offers Add-on and Google Search, and names the consultation form's", () => {
    expect(CHANNEL_NAMES.add_on).toBe("Add-on");
    expect(CHANNEL_NAMES.google_search).toBe("Google Search");
    expect(leadSourceName("complimentary")).toBe("Complimentary DC Form");
  });

  it("reads a channel or a website form", () => {
    expect(parseSourceKey("add_on")).toEqual({ source: "add_on", websiteForm: null });
    expect(parseSourceKey("website_form")).toEqual({ source: "website_form", websiteForm: null });
    expect(parseSourceKey("form:enquire-now")).toEqual({ source: "website_form", websiteForm: "enquire-now" });
  });

  it("refuses anything else", () => {
    for (const key of ["", "google_sheets", "toString", "form:", "form:Bad Form", "nope"]) {
      expect(parseSourceKey(key)).toBeNull();
      expect(updateEnquirySchema.safeParse({ sourceKey: key }).success).toBe(false);
    }
    expect(updateEnquirySchema.safeParse({ sourceKey: "google_search" }).success).toBe(true);
  });

  it("replaces the old source tag", () => {
    const tags = mergeLeadTags(["source:complimentary", "vip"], {}, { source: "google_search" });
    expect(tags).toEqual(["source:google_search", "vip"]);
    expect(formatTag(tags[0]).label).toBe("Google Search");
  });
});
