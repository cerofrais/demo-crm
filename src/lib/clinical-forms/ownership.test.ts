import { describe, it, expect } from "vitest";
import { formNamesLeaver, nameWrittenOnForm } from "./ownership";

// What the card-splitting scripts move without asking a person.
describe("formNamesLeaver", () => {
  it("moves a form that names the leaving person and not the one staying", () => {
    expect(formNamesLeaver("Srinath L", "Srinath Lingamdinne", "Aruna Elimineti")).toBe(true);
  });

  it("keeps a form still carrying the card's own prefilled name", () => {
    expect(formNamesLeaver("Aruna Elimineti", "Srinath Lingamdinne", "Aruna Elimineti")).toBe(false);
  });

  it("keeps a form whose name could be either, or that names nobody", () => {
    expect(formNamesLeaver("S", "Srinath", "Swapna")).toBe(false);
    expect(formNamesLeaver(null, "Srinath", "Aruna")).toBe(false);
    expect(formNamesLeaver("  --  ", "Srinath", "Aruna")).toBe(false);
  });
});

describe("nameWrittenOnForm", () => {
  it("reads either name field", () => {
    expect(nameWrittenOnForm({ name: " Asha " })).toBe("Asha");
    expect(nameWrittenOnForm({ guestName: "Ravi" })).toBe("Ravi");
    expect(nameWrittenOnForm({ name: "" })).toBeNull();
    expect(nameWrittenOnForm({})).toBeNull();
    expect(nameWrittenOnForm(null)).toBeNull();
  });
});
