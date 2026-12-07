import { describe, expect, it } from "vitest";
import { createEnquirySchema } from "./validation";

const base = { fullName: "Asha Menon", source: "website_form" as const };

/**
 * A manually created lead needs SOME way to reach the person — but it was
 * the phone specifically, so a rep holding nothing but an email address
 * could not open a card. Email-only leads already arrived through the
 * inbound mailbox and the website form; only the dialog disagreed.
 */
describe("createEnquirySchema — how a lead can be reached", () => {
  it("accepts a phone alone, as before", () => {
    expect(createEnquirySchema.parse({ ...base, phone: "+919876543210" }).phone).toBe(
      "+919876543210",
    );
  });

  it("accepts an email alone", () => {
    const parsed = createEnquirySchema.parse({ ...base, email: "asha@example.com" });
    expect(parsed.email).toBe("asha@example.com");
    expect(parsed.phone).toBeUndefined();
  });

  it("treats a blank phone as absent rather than malformed", () => {
    // The dialog sends "" for an untouched field; without the transform that
    // failed the regex instead of reading as "no phone given".
    expect(createEnquirySchema.parse({ ...base, phone: "", email: "a@b.com" }).phone).toBeUndefined();
  });

  it("refuses a lead with neither", () => {
    // Not reachable, not matchable to the guest when they come back — a note,
    // not a lead.
    const r = createEnquirySchema.safeParse(base);
    expect(r.success).toBe(false);
    if (!r.success) expect(r.error.issues[0].message).toMatch(/phone number or an email/i);
  });

  it("still refuses a malformed phone, with or without an email", () => {
    expect(createEnquirySchema.safeParse({ ...base, phone: "12345" }).success).toBe(false);
    expect(
      createEnquirySchema.safeParse({ ...base, phone: "12345", email: "a@b.com" }).success,
    ).toBe(false);
  });
});
