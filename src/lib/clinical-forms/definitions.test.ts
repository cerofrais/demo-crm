import { describe, it, expect } from "vitest";
import { CLINICAL_FORMS, answerFields, type ClinicalField } from "./definitions";

const dupes = (xs: readonly string[]) => xs.filter((x, i) => xs.indexOf(x) !== i);

describe("clinical form definitions", () => {
  it("covers the nine forms once each", () => {
    expect(CLINICAL_FORMS).toHaveLength(9);
    expect(dupes(CLINICAL_FORMS.map((f) => f.type))).toEqual([]);
  });

  // A repeated key would make two inputs silently write to one answer.
  it("never repeats a key within a form, or an option within a field", () => {
    for (const f of CLINICAL_FORMS) {
      expect(dupes(answerFields(f).map((x) => x.key)), f.type).toEqual([]);
      const all: ClinicalField[] = f.sections.flatMap((s) => [...s.fields]);
      for (const field of all) {
        const subs = field.type === "repeat" ? field.fields : [field];
        if (field.type === "repeat") expect(dupes(field.fields.map((x) => x.key)), `${f.type}.${field.key}`).toEqual([]);
        for (const s of subs) if ("options" in s) expect(dupes(s.options), `${f.type}.${s.key}`).toEqual([]);
      }
    }
  });

  it("dates entries by a field that exists", () => {
    for (const f of CLINICAL_FORMS) {
      if (f.dateField) expect(answerFields(f).find((x) => x.key === f.dateField)?.type, f.type).toBe("date");
    }
  });
});
