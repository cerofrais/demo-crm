import { describe, expect, it } from "vitest";
import { enquiryWebhookSchema } from "./validation";
import { slugifyTag } from "./lead-tags";

/**
 * The tags a lead SHEET puts on every lead it produces.
 *
 * The n8n workflow is shared by every sheet, so a sheet that is its own ad
 * spend (the International/USA one) has no other way to mark its leads:
 * campaignLabel carries Meta's own campaign name and varies row to row.
 */
describe("enquiryWebhookSchema — tags from the source sheet", () => {
  const base = { fullName: "Asha Menon", phone: "+14155550123" };

  it("accepts tags as staff would type them", () => {
    const parsed = enquiryWebhookSchema.parse({ ...base, tags: ["Int US Oct26"] });
    expect(parsed.tags).toEqual(["Int US Oct26"]);
  });

  it("lands on the same chip a rep typing it by hand would get", () => {
    // The ingest slugifies before handing them to createEnquiry, so the sheet
    // tag and a hand-typed one are one tag rather than two in the picker.
    expect(slugifyTag("Int US Oct26")).toBe("int-us-oct26");
  });

  it("is optional — every existing sheet sends no tags at all", () => {
    expect(enquiryWebhookSchema.parse(base).tags).toBeUndefined();
  });

  it("refuses a runaway list or an empty tag", () => {
    expect(() => enquiryWebhookSchema.parse({ ...base, tags: [""] })).toThrow();
    expect(() =>
      enquiryWebhookSchema.parse({ ...base, tags: Array.from({ length: 11 }, (_, i) => `t${i}`) }),
    ).toThrow();
  });
});
