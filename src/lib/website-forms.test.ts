import { describe, expect, it } from "vitest";
import { leadSourceKey, leadSourceName, sourceWhere } from "./lead-source";
import { alsoFormTag, formatTag, mergeLeadTags } from "./lead-tags";
import { WEBSITE_FORMS, websiteFormFromSubject, websiteFormName } from "./website-forms";
import { sourceInSql } from "./analytics/source-sql";
import { filtersSchema } from "./analytics/schema";

describe("which form a notification subject names", () => {
  // Every subject the site had sent by 2 December 2026.
  it.each([
    ["Viewing Sample Itinerary - Form Submission", "viewing-sample-itinerary", "Viewing Sample Itinerary"],
    ["Enquire now form - New Enquiry", "enquire-now", "Enquire Now"],
    ["Packages - Form Submission", "packages", "Packages Form"],
    ["New Weight Loss Management Inquiry - trewellness.in", "weight-loss-management", "Weight Loss Management"],
    ["Accomodation Page form - New Enquiry", "accommodation", "Accommodation Page"],
    ["Contact form - New Enquiry", "contact", "Contact Form"],
    ["Offers - Form Submission", "offers", "Offers Form"],
    ["Theraphy Page form - New Enquiry", "therapy", "Therapy Page"],
    ["New Sleep Restoration Inquiry - trewellness.in", "sleep-restoration", "Sleep Restoration"],
    ["New Bridal Campaign Inquiry - trewellness.in", "bridal-campaign", "Bridal Campaign"],
    ["New Harmonising Hormones Inquiry - trewellness.in", "harmonising-hormones", "Harmonising Hormones"],
    ["GLP 1 Supportive Care Page form - New Enquiry", "glp-1-supportive-care", "GLP-1 Supportive Care"],
    ["New Pain Management & Sports Recovery Inquiry - trewellness.in", "pain-management-sports-recovery", "Pain Management & Sports Recovery"],
  ])("%s", (subject, id, name) => {
    expect(websiteFormFromSubject(subject)).toBe(id);
    expect(websiteFormName(id)).toBe(name);
  });

  it("reads a forwarded or externally-marked notification", () => {
    expect(websiteFormFromSubject("Fwd: [External] Packages - Form Submission")).toBe("packages");
  });

  it("gives a form it has never seen its own id and name", () => {
    const id = websiteFormFromSubject("New Gut Health Reset Inquiry - trewellness.in")!;
    expect(id).toBe("gut-health-reset");
    expect(websiteFormName(id)).toBe("Gut Health Reset");
    expect(websiteFormFromSubject("Corporate Retreats Page form - New Enquiry")).toBe("corporate-retreats");
  });

  it.each([
    "Re: Viewing Sample Itinerary - Form Submission",
    "[External] Re: Contact form - New Enquiry",
    "Greetings from Trē Wellness",
    "New Lead: Pre-Booking Guest Medical Screening Form",
    "Complimentary Doctor Consultation Request\u200b form - New Enquiry",
    "",
  ])("names none for %j", (subject) => {
    expect(websiteFormFromSubject(subject)).toBeNull();
  });

  it("recognises every listed form by its own id", () => {
    for (const f of WEBSITE_FORMS) expect(websiteFormFromSubject(`${f.id.replace(/-/g, " ")} - Form Submission`)).toBe(f.id);
  });
});

describe("a website lead's source", () => {
  const lead = { source: "website_form", websiteForm: "enquire-now" };

  it("is the form it came from", () => {
    expect(leadSourceName(leadSourceKey(lead))).toBe("Enquire Now");
    expect(leadSourceName(leadSourceKey({ source: "website_form", websiteForm: null }))).toBe("Website");
    expect(leadSourceName(leadSourceKey({ source: "instagram" }))).toBe("Instagram");
  });

  it("is its source tag, replacing the plain Website one", () => {
    const tags = mergeLeadTags(["source:website_form", "high-intent"], {}, lead);
    expect(tags).toEqual(["source:form:enquire-now", "high-intent"]);
    expect(formatTag(tags[0]).label).toBe("Enquire Now");
  });

  it("names a second form sent by the same guest", () => {
    expect(formatTag(alsoFormTag("viewing-sample-itinerary")).label).toBe("Also Viewing Sample Itinerary");
  });

  it("can be filtered by form, or as every website lead", () => {
    expect(sourceWhere("form:enquire-now")).toEqual({ source: "website_form", websiteForm: "enquire-now" });
    expect(sourceWhere("website_form")).toEqual({ source: "website_form" });
  });

  it("can be filtered the same two ways in Analytics", () => {
    expect(filtersSchema.shape.sources.safeParse(["form:enquire-now", "phone"]).success).toBe(true);
    expect(filtersSchema.shape.sources.safeParse(["form:'; drop"]).success).toBe(false);
    expect(filtersSchema.shape.sources.safeParse(["google_sheets"]).success).toBe(false);
    expect(sourceInSql(["website_form"]).sql).toContain("source LIKE 'form:%'");
    expect(sourceInSql(["form:enquire-now"]).sql).not.toContain("LIKE");
  });
});
