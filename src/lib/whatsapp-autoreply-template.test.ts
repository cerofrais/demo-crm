import { describe, expect, it } from "vitest";
import {
  AUTOREPLY_PARAM_TOKENS,
  fillAutoReplyParams,
  isTemplateReply,
  suggestAutoReplyParams,
} from "./whatsapp-autoreply-template";

describe("fillAutoReplyParams", () => {
  it("puts this guest's first name where the token is", () => {
    expect(fillAutoReplyParams(["[name]"], { fullName: "Seema Rani" })).toEqual(["Seema"]);
    expect(fillAutoReplyParams(["[full_name]"], { fullName: "Seema Rani" })).toEqual(["Seema Rani"]);
  });

  it("leaves a literal value alone", () => {
    // The second placeholder of these templates is usually a package name or
    // a phone number the admin typed once.
    expect(fillAutoReplyParams(["[name]", "Mini Detox"], { fullName: "Dinesh Reddy" })).toEqual([
      "Dinesh",
      "Mini Detox",
    ]);
  });

  it("substitutes a token sitting inside other text", () => {
    expect(fillAutoReplyParams(["Dear [name], welcome"], { fullName: "Asha" })).toEqual([
      "Dear Asha, welcome",
    ]);
  });

  it("never resolves to an empty parameter", () => {
    // WhatsApp hands us a number before it hands us a profile name, and Meta
    // rejects a template whose parameter is empty — which would drop the whole
    // reply rather than greeting someone awkwardly.
    expect(fillAutoReplyParams(["[name]"], { fullName: null })).toEqual(["there"]);
    expect(fillAutoReplyParams(["[name]"], {})).toEqual(["there"]);
    expect(fillAutoReplyParams(["[name]"], { fullName: "   " })).toEqual(["there"]);
  });

  it("falls back across the two name tokens", () => {
    // A single-word name is both the first name and the full name.
    expect(fillAutoReplyParams(["[name]", "[full_name]"], { fullName: "Asha" })).toEqual([
      "Asha",
      "Asha",
    ]);
  });

  it("offers only tokens it can fill for any guest", () => {
    for (const t of AUTOREPLY_PARAM_TOKENS) {
      expect(fillAutoReplyParams([t.token], { fullName: "Seema Rani" })[0]).not.toContain("[");
    }
  });
});

describe("suggestAutoReplyParams", () => {
  it("guesses the name token for a name-ish placeholder", () => {
    expect(suggestAutoReplyParams(["customer_name"])).toEqual(["[name]"]);
    expect(suggestAutoReplyParams(["1"])).toEqual(["[name]"]);
  });

  it("leaves anything else blank rather than guessing wrong", () => {
    expect(suggestAutoReplyParams(["1", "2"])).toEqual(["[name]", ""]);
    expect(suggestAutoReplyParams(["business_name"])).toEqual([""]);
    expect(suggestAutoReplyParams(["package"])).toEqual([""]);
  });
});

describe("isTemplateReply", () => {
  it("needs both the name and the language", () => {
    expect(isTemplateReply({ templateName: "rakhi_2026_1", templateLanguage: "en" })).toBe(true);
    expect(isTemplateReply({ templateName: "rakhi_2026_1", templateLanguage: null })).toBe(false);
    expect(isTemplateReply({ templateName: null, templateLanguage: null })).toBe(false);
  });
});
