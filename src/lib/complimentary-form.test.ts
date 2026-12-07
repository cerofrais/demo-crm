/** The complimentary doctor consultation form is told apart from the screening
 *  form: its records and the leads it opens are marked Complimentary. */
import { describe, expect, it } from "vitest";
import { formatTag, mergeLeadTags } from "./lead-tags";
import { formLeadSource, parseFormEmail, wasOpenedByConsultationForm } from "./medical-form-parser";

const consultation = `Following is the Complimentary Doctor Consultation Request form submitted
on trewellness.in.

1. Your Information

Name : Asha Test
Mobile Number : +919800000001
City : Hyderabad
`;
const screening = `First Name Asha
Last Name Test
Mobile Number +919800000001
`;
const SCREENING = "New Lead: Pre-Booking Guest Medical Screening Form";
const CONSULTATION = "Fwd: Complimentary Doctor Consultation Request form - New Enquiry";

describe("reading which form an email carries", () => {
  it("marks the consultation form", () => {
    const got = parseFormEmail(CONSULTATION, consultation)!;
    expect(got.contact.complimentary).toBe(true);
    expect(formLeadSource(got.contact)).toBe("complimentary");
  });

  it("does not mark the screening form", () => {
    const got = parseFormEmail(SCREENING, screening)!;
    expect(got.contact.complimentary).toBeUndefined();
    expect(formLeadSource(got.contact)).toBe("pre_arrival");
  });
});

describe("which old leads the consultation form opened", () => {
  it("counts a lead whose first email is the form", () => {
    expect(wasOpenedByConsultationForm({ subject: CONSULTATION, body: consultation }, null)).toBe(true);
  });

  it("leaves a screening form lead and a reply alone", () => {
    expect(wasOpenedByConsultationForm({ subject: SCREENING, body: screening }, null)).toBe(false);
    expect(wasOpenedByConsultationForm({ subject: `Re: ${CONSULTATION}`, body: consultation }, null)).toBe(false);
  });

  it("goes by the requested slot when the lead has no email", () => {
    expect(wasOpenedByConsultationForm(null, "How they heard about us: Friend\nRequested consultation: Date - 2027-01-02")).toBe(true);
    expect(wasOpenedByConsultationForm(null, "How they heard about us: Friend")).toBe(false);
  });
});

describe("the complimentary source tag", () => {
  it("replaces the pre-arrival one", () => {
    const tags = mergeLeadTags(["source:pre_arrival", "detox"], {}, { source: "complimentary" });
    expect(tags).toEqual(["source:complimentary", "detox"]);
    expect(formatTag(tags[0]).label).toBe("Complimentary DC Form");
  });
});
