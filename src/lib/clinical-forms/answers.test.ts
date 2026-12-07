import { describe, it, expect } from "vitest";
import { CLINICAL_FORMS, answerFields, clinicalFormDefinition, type ClinicalField } from "./definitions";
import { ANSWER_LIMITS, formDateFromAnswers, parseAnswers, stableStringify } from "./answers";

const def = (type: string) => clinicalFormDefinition(type)!;

/** A filled-in answer of the right shape for any field. */
function sample(field: Exclude<ClinicalField, { type: "static" }>): unknown {
  switch (field.type) {
    case "text":
    case "textarea":
      return "something";
    case "number":
      return "72.5";
    case "date":
      return "2026-03-04";
    case "time":
      return "07:30";
    case "choice":
      return field.options[0];
    case "multi":
      return [...field.options];
    case "yesno":
      return { answer: "yes", detail: "since 2020" };
    case "scale":
      return "10";
    case "table":
      return Object.fromEntries(
        field.rows.map((r) => [
          r.key,
          Object.fromEntries(field.columns.map((c) => [c.key, c.options?.[0] ?? "x"])),
        ]),
      );
    case "repeat":
      return [Object.fromEntries(field.fields.map((f) => [f.key, sample(f)])), {}];
  }
}

describe("clinical form answer validation", () => {
  it.each(CLINICAL_FORMS.map((f) => [f.type, f] as const))(
    "accepts a fully filled %s and an empty draft of it",
    (_type, form) => {
      const full = Object.fromEntries(answerFields(form).map((f) => [f.key, sample(f)]));
      const parsed = parseAnswers(form, full);
      expect(parsed.ok ? "" : parsed.message).toBe("");
      expect(parsed.ok && parsed.answers).toEqual(full);
      expect(parseAnswers(form, {}).ok).toBe(true);
    },
  );

  it("accepts cleared answers", () => {
    const parsed = parseAnswers(def("guest_admission"), {
      name: "",
      dateOfBirth: "",
      surgery: { answer: "", detail: "" },
      painScale: "",
      diet: [],
    });
    expect(parsed.ok).toBe(true);
  });

  it("refuses keys the definition does not have, at every depth", () => {
    expect(parseAnswers(def("guest_admission"), { nope: "x" }).ok).toBe(false);
    expect(parseAnswers(def("therapy_chart"), { days: [{ nope: "x" }] }).ok).toBe(false);
    expect(parseAnswers(def("physio_assessment"), { posture: { nope: {} } }).ok).toBe(false);
    expect(parseAnswers(def("physio_assessment"), { posture: { anterior: { nope: "" } } }).ok).toBe(false);
    expect(
      parseAnswers(def("guest_admission"), { surgery: { answer: "yes", detail: "", extra: 1 } }).ok,
    ).toBe(false);
  });

  it("holds no answer for printed text", () => {
    expect(parseAnswers(def("guest_admission"), { houseRules: "agreed" }).ok).toBe(false);
  });

  it("refuses wrong shapes and values", () => {
    const admission = def("guest_admission");
    for (const bad of [
      { name: 5 },
      { name: null },
      { dateOfBirth: "04/03/2026" },
      { dateOfBirth: "2026-02-30" },
      { diet: "Vegetarian" },
      { diet: ["Carnivore"] },
      { diet: ["Mixed", "Mixed"] },
      { surgery: "yes" },
      { surgery: { answer: "maybe", detail: "" } },
      { painScale: "11" },
      { painScale: 3 },
    ]) {
      expect(parseAnswers(admission, bad).ok, JSON.stringify(bad)).toBe(false);
    }
    expect(parseAnswers(def("daily_follow_up"), { entries: [{ time: "25:00" }] }).ok).toBe(false);
    expect(parseAnswers(def("daily_follow_up"), { entries: {} }).ok).toBe(false);
    expect(parseAnswers(def("physio_assessment"), { reflexes: { btr: { right: "brisk" } } }).ok).toBe(false);
    for (const notAnObject of [null, [], "x", 3]) {
      expect(parseAnswers(admission, notAnObject).ok).toBe(false);
    }
  });

  it("bounds string lengths and repeat counts", () => {
    const admission = def("guest_admission");
    expect(parseAnswers(admission, { name: "a".repeat(ANSWER_LIMITS.text) }).ok).toBe(true);
    expect(parseAnswers(admission, { name: "a".repeat(ANSWER_LIMITS.text + 1) }).ok).toBe(false);
    expect(parseAnswers(admission, { address: "a".repeat(ANSWER_LIMITS.textarea + 1) }).ok).toBe(false);
    const days = (n: number) => ({ days: Array.from({ length: n }, () => ({ date: "2026-03-04" })) });
    expect(parseAnswers(def("therapy_chart"), days(ANSWER_LIMITS.repeatItems)).ok).toBe(true);
    expect(parseAnswers(def("therapy_chart"), days(ANSWER_LIMITS.repeatItems + 1)).ok).toBe(false);
  });

  it("bounds the whole form, not only each box", () => {
    const entries = Array.from({ length: 80 }, () => ({ notes: "a".repeat(ANSWER_LIMITS.textarea) }));
    expect(parseAnswers(def("daily_follow_up"), { entries }).ok).toBe(false);
  });

  it("never quotes what was typed back in an error", () => {
    const parsed = parseAnswers(def("guest_admission"), {
      diet: ["PRIVATE-A"],
      painScale: "PRIVATE-B",
      surgery: { answer: "yes", detail: "PRIVATE-C".repeat(500) },
    });
    expect(parsed.ok).toBe(false);
    expect(!parsed.ok && parsed.message).not.toContain("PRIVATE");
  });
});

describe("stableStringify", () => {
  it("ignores key order but not array order", () => {
    expect(stableStringify({ a: "1", b: { c: "2", d: "3" } })).toBe(
      stableStringify({ b: { d: "3", c: "2" }, a: "1" }),
    );
    expect(stableStringify({ a: ["1", "2"] })).not.toBe(stableStringify({ a: ["2", "1"] }));
  });
});

describe("formDateFromAnswers", () => {
  it("uses the form's own date field, else the fallback", () => {
    expect(formDateFromAnswers(def("therapy_consent"), { consentDate: "2026-01-02" }, "2026-05-05")).toBe("2026-01-02");
    expect(formDateFromAnswers(def("therapy_consent"), { consentDate: "" }, "2026-05-05")).toBe("2026-05-05");
    expect(formDateFromAnswers(def("therapy_chart"), {}, "2026-05-05")).toBe("2026-05-05");
  });
});
