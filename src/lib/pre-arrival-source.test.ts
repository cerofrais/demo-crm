import { describe, expect, it } from "vitest";
import { formatTag, mergeLeadTags } from "./lead-tags";
import { wasOpenedByForm } from "./medical-form-parser";

const email = (subject: string, body = "x") => ({ subject, body });
const SCREENING = "New Lead: Pre-Booking Guest Medical Screening Form";

describe("which old email leads a pre-arrival form opened", () => {
  it("counts a lead whose first email is the screening form, or a forward of it", () => {
    expect(wasOpenedByForm(email(SCREENING), null)).toBe(true);
    expect(wasOpenedByForm(email(`Fwd: ${SCREENING}`), null)).toBe(true);
  });

  it("counts the doctor consultation request, known by its body", () => {
    expect(wasOpenedByForm(email("Fwd: request", "Complimentary Doctor Consultation Request ..."), null)).toBe(true);
  });

  it("counts a lead with no email on it whose notes a form wrote", () => {
    expect(wasOpenedByForm(null, "How they heard about us: Friend")).toBe(true);
    expect(wasOpenedByForm(null, "Father/Spouse name: A\nHow they heard about us: Friend")).toBe(true);
  });

  it("leaves an enquiry that began another way as email", () => {
    expect(wasOpenedByForm(email("Question about detox"), "How they heard about us: Friend")).toBe(false);
    expect(wasOpenedByForm(email(`Re: ${SCREENING}`), null)).toBe(false);
    expect(wasOpenedByForm(null, "Inbound email: hello")).toBe(false);
    expect(wasOpenedByForm(null, null)).toBe(false);
  });
});

describe("the pre-arrival source tag", () => {
  it("replaces the email one", () => {
    const tags = mergeLeadTags(["source:email", "detox"], {}, { source: "pre_arrival" });
    expect(tags).toEqual(["source:pre_arrival", "detox"]);
    expect(formatTag(tags[0]).label).toBe("Pre-arrival");
  });
});
