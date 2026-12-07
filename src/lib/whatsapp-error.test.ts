import { describe, expect, it } from "vitest";
import { explainWhatsAppFailure, failedBecauseNotOnWhatsApp } from "./whatsapp-error";

describe("explainWhatsAppFailure", () => {
  it("reads the code off Meta's own wording", () => {
    // Exactly as the Cloud API status webhook stores it.
    const f = explainWhatsAppFailure("131026: Message Undeliverable.")!;
    expect(f.code).toBe("131026");
    expect(f.summary).toMatch(/no whatsapp/i);
    expect(f.raw).toBe("131026: Message Undeliverable.");
  });

  it("names the one failure that is about the recipient, not the message", () => {
    // A number with no WhatsApp account will never receive anything — no
    // retry, template or waiting period fixes it, which is why it is flagged
    // apart from every other failure.
    expect(failedBecauseNotOnWhatsApp("131026: Message Undeliverable.")).toBe(true);
    expect(failedBecauseNotOnWhatsApp("131049: In order to maintain a healthy ecosystem…")).toBe(false);
    expect(failedBecauseNotOnWhatsApp("131047: more than 24 hours have passed")).toBe(false);
  });

  it("explains the three codes this deployment actually hits most", () => {
    expect(explainWhatsAppFailure("131049: anything")!.summary).toMatch(/marketing limit/i);
    expect(explainWhatsAppFailure("131047: anything")!.summary).toMatch(/24-hour/i);
    expect(explainWhatsAppFailure("130472: anything")!.summary).toMatch(/experiment/i);
  });

  it("accepts the other shapes a code arrives in", () => {
    expect(explainWhatsAppFailure("(#131026) Message Undeliverable")!.code).toBe("131026");
    expect(explainWhatsAppFailure("131026 - Message Undeliverable")!.code).toBe("131026");
  });

  it("keeps an unfamiliar code's own words instead of flattening it", () => {
    // A code we have never seen is the one most worth reading verbatim.
    const f = explainWhatsAppFailure("139999: Some brand new Meta problem")!;
    expect(f.code).toBe("139999");
    expect(f.summary).toBe("Some brand new Meta problem");
  });

  it("explains a failure that arrived with no code at all", () => {
    expect(explainWhatsAppFailure("fetch failed")!.summary).toMatch(/could not reach whatsapp/i);
    expect(explainWhatsAppFailure("fetch failed")!.code).toBeNull();
    expect(failedBecauseNotOnWhatsApp("number does not exist")).toBe(true);
  });

  it("is nothing when there was no error", () => {
    expect(explainWhatsAppFailure(null)).toBeNull();
    expect(explainWhatsAppFailure("")).toBeNull();
    expect(explainWhatsAppFailure("   ")).toBeNull();
    expect(failedBecauseNotOnWhatsApp(null)).toBe(false);
  });

  it("never returns an empty summary", () => {
    for (const input of ["131026:", "999:", "x", "0: bad token"]) {
      expect(explainWhatsAppFailure(input)!.summary.trim()).not.toBe("");
    }
  });
});
