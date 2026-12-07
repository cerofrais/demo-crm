import { describe, expect, it } from "vitest";
import { effectiveFormDate, formBecomesLead, FORM_LEAD_CUTOFF } from "./form-cutoff";

describe("form lead cutoff (1 Aug 2026 IST, older of form date / arrival)", () => {
  it("starts at midnight IST on 1 August", () => {
    expect(FORM_LEAD_CUTOFF.toISOString()).toBe("2026-07-31T18:30:00.000Z");
  });

  it("takes the older of the two dates", () => {
    const header = new Date("2026-07-20T10:00:00Z");
    const arrived = new Date("2026-08-05T10:00:00Z");
    expect(effectiveFormDate(header, arrived)?.toISOString()).toBe(header.toISOString());
    expect(effectiveFormDate(arrived, header)?.toISOString()).toBe(header.toISOString());
  });

  it("a form dated July that only arrived in August is still history", () => {
    expect(formBecomesLead(new Date("2026-07-30T10:00:00Z"), new Date("2026-08-04T10:00:00Z"))).toBe(false);
  });

  it("a form from 1 Aug IST onward becomes a lead, one minute before does not", () => {
    expect(formBecomesLead(new Date("2026-07-31T18:30:00Z"), new Date("2026-07-31T18:31:00Z"))).toBe(true);
    expect(formBecomesLead(new Date("2026-07-31T18:29:00Z"), new Date("2026-08-02T00:00:00Z"))).toBe(false);
  });

  it("ignores a missing or invalid date, and treats no date at all as recent", () => {
    expect(effectiveFormDate(null, new Date("2026-09-01T00:00:00Z"))?.toISOString()).toBe("2026-09-01T00:00:00.000Z");
    expect(effectiveFormDate(new Date("nope"), undefined)).toBeNull();
    expect(formBecomesLead(null, null)).toBe(true);
    expect(formBecomesLead(undefined, new Date("2026-06-01T00:00:00Z"))).toBe(false);
  });
});
