import { describe, expect, it } from "vitest";
import { CURRENCIES, currencySymbol, formatMoney, toCurrency } from "./currency";
import { formatINR } from "./utils";

describe("toCurrency", () => {
  it("accepts the four we support", () => {
    for (const c of CURRENCIES) expect(toCurrency(c)).toBe(c);
  });

  it("reads anything else as rupees", () => {
    // Every lead written before this field existed, plus anything
    // hand-edited. A lead whose currency cannot be read is an INR lead, not
    // an error — the amount still has to render.
    expect(toCurrency(null)).toBe("INR");
    expect(toCurrency(undefined)).toBe("INR");
    expect(toCurrency("")).toBe("INR");
    expect(toCurrency("JPY")).toBe("INR");
    expect(toCurrency("inr")).toBe("INR"); // case matters: stored uppercase
  });
});

describe("formatMoney", () => {
  it("groups rupees the Indian way and the rest the Western way", () => {
    // Not cosmetic — a rupee figure grouped in thousands reads as the wrong
    // number to the people who work with it all day.
    expect(formatMoney(120000, "INR")).toBe("₹1,20,000");
    expect(formatMoney(120000, "USD")).toContain("120,000");
    expect(formatMoney(120000, "USD")).not.toContain("1,20,000");
  });

  it("carries each currency's own symbol", () => {
    expect(formatMoney(5000, "USD")).toContain("$");
    expect(formatMoney(5000, "EUR")).toContain("€");
    expect(formatMoney(5000, "GBP")).toContain("£");
  });

  it("shows no amount as a dash, never a zero", () => {
    // "Not quoted" and "quoted nothing" are different facts.
    expect(formatMoney(null, "USD")).toBe("—");
    expect(formatMoney(undefined)).toBe("—");
    expect(formatMoney(0, "INR")).toBe("₹0");
  });

  it("drops the fraction — nobody quotes a retreat to the cent", () => {
    expect(formatMoney(1500, "USD")).not.toContain(".00");
  });

  it("defaults to rupees so a caller with no currency is unchanged", () => {
    expect(formatMoney(98000)).toBe(formatMoney(98000, "INR"));
  });

  it("matches formatINR for rupees, so nothing shifts on existing screens", () => {
    for (const amount of [0, 1, 999, 98000, 1234567]) {
      expect(formatMoney(amount, "INR")).toBe(formatINR(amount));
    }
    expect(formatMoney(null, "INR")).toBe(formatINR(null));
  });
});

describe("currencySymbol", () => {
  it("gives the symbol the AI prompts and plain-text summaries need", () => {
    expect(currencySymbol("INR")).toBe("₹");
    expect(currencySymbol("USD")).toBe("$");
    expect(currencySymbol(null)).toBe("₹");
  });
});
