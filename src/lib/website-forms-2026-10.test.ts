import { describe, expect, it } from "vitest";
import { parseLandingPageForm, parseWebsiteFormEmail } from "./website-form-parser";
import {
  DOCTOR_CONSULTATION_BODY_MARKER,
  normalizeDoctorConsultationBody,
  parseMedicalScreeningForm,
} from "./medical-form-parser";

/**
 * The form set trewellness.in documented in Oct 2026 — GLP-1 Supportive
 * Care, Offers, the Privacy Policy checkbox on Sample Itinerary, and the
 * Complimentary Doctor Consultation Request.
 *
 * Each body here is the site's own worked example from that spec. They are
 * pinned because the failure mode of this parser is silent: an unrecognised
 * label does not error, it runs on into the previous field's value.
 */
describe("GLP-1 Supportive Care", () => {
  const BODY =
    "Dear teat, Following is the GLP 1 Supportive Care inquiry submitted on trewellness.in. " +
    "Page URL : https://trewellness.in/glp-1-supportive-care/ Name : teat Email : webadmin@stwi.in " +
    "Phone : +917575841963 Preferred Program : 14-21 Day Extended Recovery Retreat Date : 2026-10-23";

  it("keeps the phone, which the unknown labels after it used to swallow", () => {
    // "Preferred Program" and "Retreat Date" were not labels, so the phone's
    // value ran to the end of the body and stopped being a parseable number.
    expect(parseWebsiteFormEmail(BODY)?.phone).toBe("+917575841963");
  });

  it("reads the programme and the retreat date", () => {
    const lead = parseWebsiteFormEmail(BODY)!;
    expect(lead.package).toBe("14-21 Day Extended Recovery");
    expect(lead.checkinDate).toBe("2026-10-23");
  });
});

describe("Offers", () => {
  const BODY =
    "Page URL : https://trewellness.in/offers/ Name : Mr test stwi Age : 20 Email : webadmin@stwi.in " +
    "Phone : +971 7574841963 City : ahmedabad Preferred Check in Date : 2026-10-23 " +
    "Promotion Preference : 1 Day Gift Voucher Message: test by stwi for offer page";

  it("reads the promotion as a package, and leaves the date clean", () => {
    // This page calls the package a promotion. Unrecognised, it appended
    // itself to the check-in date, which then could not be parsed.
    const lead = parseWebsiteFormEmail(BODY)!;
    expect(lead.checkinDate).toBe("2026-10-23");
    expect(lead.package).toBe("1 Day Gift Voucher");
  });
});

describe("Sample Itinerary — privacy consent", () => {
  const BODY =
    "Page URL : https://trewellness.in/disease-management/ Name : test STWI Email : office@stwi.in " +
    "Phone : +91 7574841963 Package Preference : Disease Management Looking For : Healthy Aging & Longevity " +
    "Privacy Consent : Consented: I agree to the Privacy Policy and would like to receive health " +
    "and wellness updates from Tre Wellness.";

  it("stops the consent text bleeding into the answer before it", () => {
    const lead = parseWebsiteFormEmail(BODY)!;
    expect(lead.lookingFor).toBe("Healthy Aging & Longevity");
  });

  it("keeps what they actually agreed to", () => {
    expect(parseWebsiteFormEmail(BODY)?.privacyConsent).toMatch(/^Consented: I agree/);
  });
});

describe("Complimentary Doctor Consultation Request", () => {
  const BODY =
    "Following is the Complimentary Doctor Consultation Request form submitted on trewellness.in. " +
    "1. Your Information Name : teststwi Date of Birth : 1990-10-04 Gender : Male " +
    "Mobile Number : +917574841963 Email : webadmin@stwi.in City : AMD " +
    "Purpose of your visit to Tre Wellness? : Health Issues " +
    "Preferred Check-in Dates : 2026-10-20 To 2026-10-25 " +
    "When would you like to schedule your doctor's consultation? : Date - 2026-10-17 " +
    "When would you like to schedule your doctor's consultation? : Time - 6:00 PM " +
    "Have you been to any other Naturopathy / Ayurveda / Wellness Centre before? : Yes , test " +
    "2. About Your Health Do you have any health issues? : Yes , test " +
    "List your current Medications / Supplements : test " +
    "Are you suffering from any allergies? : Food , test " +
    "Have you become reliant on any of the below substances? : Zarda, Drugs, Paan Masala";

  const parsed = () => parseMedicalScreeningForm(normalizeDoctorConsultationBody(BODY))!;

  it("is recognised by its body, since the spec gives no subject line", () => {
    expect(BODY).toContain(DOCTOR_CONSULTATION_BODY_MARKER);
  });

  it("reads the contact details the generic parser mangled", () => {
    // Through the website-form parser the name came out holding the date of
    // birth and the gender, and the city held the whole medical history.
    const { contact } = parsed();
    expect(contact.fullName).toBe("teststwi");
    expect(contact.phone).toBe("+917574841963");
    expect(contact.city).toBe("AMD");
    expect(contact.dateOfBirth).toBe("1990-10-04");
  });

  it("puts the health answers in the health record, not a plain text column", () => {
    // The reason this form is routed to the medical parser at all: these
    // land in the application-encrypted HealthProfile.
    const { health } = parsed();
    expect(health.hasHealthIssues).toBe(true);
    expect(health.medications).toBe("test");
    expect(health.allergies).toEqual(["Food"]);
    expect(health.allergyDetails).toBe("test");
    expect(health.substanceReliance?.[0]).toContain("Zarda");
  });

  it("reads the check-in range out of the visit purpose", () => {
    const { health } = parsed();
    expect(health.purposeOfVisit).toBe("Health Issues");
    expect(health.preferredCheckIn).toBe("2026-10-20");
    expect(health.preferredCheckOut).toBe("2026-10-25");
  });

  it("keeps both halves of the requested consultation slot", () => {
    // Sent twice under one wording — date, then time. The second must not
    // overwrite the first.
    const slot = parsed().contact.consultationPreference ?? "";
    expect(slot).toContain("2026-10-17");
    expect(slot).toContain("6:00 PM");
  });

  it("never writes the slot into the encrypted health record", () => {
    expect("consultationPreference" in parsed().health).toBe(false);
  });
});

describe("ISO dates", () => {
  it("are read by the medical form's date parser", () => {
    // Every new form sends yyyy-mm-dd. The day-first patterns could not
    // match it at all, so the date of birth was simply dropped.
    const body = "First Name A Last Name B Mobile Number +917574841963 Date of Birth 1988-03-09";
    expect(parseMedicalScreeningForm(body)?.contact.dateOfBirth).toBe("1988-03-09");
  });

  it("do not disturb the day-first format the screening form still sends", () => {
    const body = "First Name A Last Name B Mobile Number +917574841963 Date of Birth 13101990";
    expect(parseMedicalScreeningForm(body)?.contact.dateOfBirth).toBe("1990-10-13");
  });
});

/**
 * The landing-page notifications carry no "Page URL" line, so the CRM infers
 * it from the subject. That makes the inferred URL the one thing a site
 * rename can quietly break — parsing still works, but the "Submitted via"
 * link in the lead's notes would 404 for whoever clicks it.
 */
describe("landing-page URLs follow the site", () => {
  const SIG = " Thanks, TRE Wellness trewellness.in Tel No.:- +91 87126 23060";

  it("points Harmonising Hormones at its new address", () => {
    // Renamed 26 Oct 2026: /harmonising-hormones/ ->
    // /womens-health-harmonising-hormones/.
    const lead = parseLandingPageForm(
      "New Harmonising Hormones Inquiry - trewellness.in",
      "Dear A Your Name : A B Contact No : +91 7574841963 Email ID : a@b.com Retreat Dates : 2026-11-02" + SIG,
    );
    expect(lead?.pageUrl).toBe("https://trewellness.in/womens-health-harmonising-hormones/");
  });

  const PAIN = "https://trewellness.in/pain-management-sports-recovery/";

  it("maps Pain Management / Sports Recovery however the subject spells it", () => {
    // The exact subject wording is not known yet, and an exact-string map
    // would miss the first time marketing writes an ampersand. These are
    // the spellings the same page is plausibly announced under.
    for (const name of [
      "Pain Management",
      "Pain Management & Sports Recovery",
      "Pain Management and Sports Recovery",
      "Pain Management Sports Recovery",
      "pain-management-sports-recovery",
      "Sports Recovery",
    ]) {
      const lead = parseLandingPageForm(
        `New ${name} Inquiry - trewellness.in`,
        "Dear A Your Name : A B Contact No : +91 7574841963 Email ID : a@b.com Retreat Dates : 2026-11-02" + SIG,
      );
      expect(lead?.pageUrl, name).toBe(PAIN);
    }
  });

  it("accepts either name for the renamed hormones page", () => {
    for (const name of ["Harmonising Hormones", "Women's Health Harmonising Hormones"]) {
      const lead = parseLandingPageForm(
        `New ${name} Inquiry - trewellness.in`,
        "Dear A Your Name : A B Contact No : +91 7574841963 Email ID : a@b.com Retreat Dates : 2026-11-02" + SIG,
      );
      expect(lead?.pageUrl, name).toBe("https://trewellness.in/womens-health-harmonising-hormones/");
    }
  });

  it("leaves the other three landing pages exactly as they were", () => {
    const cases: [string, string][] = [
      ["Weight Loss Management", "https://trewellness.in/weightloss/"],
      ["Sleep Restoration", "https://trewellness.in/sleep-restoration/"],
      ["Bridal Campaign", "https://trewellness.in/bridal/"],
    ];
    for (const [name, url] of cases) {
      const lead = parseLandingPageForm(
        `New ${name} Inquiry - trewellness.in`,
        "Dear A Your Name : A B Contact No : +91 7574841963 Email ID : a@b.com Retreat Dates : 2026-11-02" + SIG,
      );
      expect(lead?.pageUrl, name).toBe(url);
    }
  });

  it("still reads the lead itself when the programme has no mapped page", () => {
    // A new landing page nobody has mapped yet must not cost us the lead —
    // only the "Submitted via" line is missing.
    const lead = parseLandingPageForm(
      "New Gut Reset Inquiry - trewellness.in",
      "Dear A Your Name : A B Contact No : +91 7574841963 Email ID : a@b.com Retreat Dates : 2026-11-02" + SIG,
    );
    expect(lead?.fullName).toBe("A B");
    expect(lead?.phone).toBe("+917574841963");
    expect(lead?.program).toBe("Gut Reset");
    expect(lead?.pageUrl).toBeNull();
  });
});
