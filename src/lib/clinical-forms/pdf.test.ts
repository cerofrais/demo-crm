import { describe, it, expect } from "vitest";
import { PDFDocument } from "pdf-lib";
import {
  CLINICAL_FORMS,
  answerFields,
  type ClinicalAnswers,
  type ClinicalFormDefinition,
  type ClinicalFormType,
} from "./definitions";
import { buildClinicalFormPdf, printDate, renderClinicalFormPdf } from "./pdf";
import { fitText, type Slot } from "./pdf-flow";
import { FORM_LAYOUTS } from "./pdf-layouts";
import type { Rect, Rule, ScalarSpot } from "./pdf-layout-types";
import { cleanText, readAsset } from "./pdf-text";
import { AWKWARD_TEXT, LONG_TEXT, SAMPLE_CONTEXT, fullSample, partialSample, stressSample } from "./pdf-sample";

const TIMEOUT = 60_000;
const BLANK_PAGES: Record<ClinicalFormType, number> = {
  guest_admission: 6,
  therapy_chart: 1,
  daily_follow_up: 1,
  discharge_summary: 4,
  acupuncture_consent: 1,
  colon_hydrotherapy_consent: 1,
  physio_assessment: 4,
  physio_progression: 1,
  therapy_consent: 1,
};

const pagesOf = async (bytes: Uint8Array) => (await PDFDocument.load(bytes)).getPageCount();

// ---------------------------------------------------------------------------
// Layouts against definitions
// ---------------------------------------------------------------------------

/** Everything wrong with how `spot` can take the answers of a scalar field. */
function scalarProblems(where: string, field: { type: string; options?: readonly string[] }, spot: ScalarSpot | undefined): string[] {
  if (!spot) return [`${where}: no place on the page`];
  if (field.type === "multi" || field.type === "choice") {
    if (spot.kind !== "marks") return [`${where}: a list of options needs marks`];
    const missing = field.options!.filter((o) => !spot.options[o]).map((o) => `${where}: no mark for "${o}"`);
    const stale = Object.keys(spot.options)
      .filter((o) => !field.options!.includes(o))
      .map((o) => `${where}: mark for "${o}", which is not an option`);
    return [...missing, ...stale];
  }
  if (spot.kind === "marks") return [`${where}: text cannot be marks`];
  if (spot.kind === "dateParts" && field.type !== "date") return [`${where}: only a date has day/month/year parts`];
  return [];
}

function layoutProblems(def: ClinicalFormDefinition): string[] {
  const layout = FORM_LAYOUTS[def.type];
  const out: string[] = [];
  for (const field of answerFields(def)) {
    const where = `${def.type}.${field.key}`;
    const spot = layout.fields[field.key];
    if (!spot) {
      out.push(`${where}: no layout entry`);
      continue;
    }
    if (spot.page < 0 || spot.page >= layout.pages.length) out.push(`${where}: no such page ${spot.page}`);
    if (field.type === "yesno") {
      if (spot.kind !== "yesno") out.push(`${where}: needs a yes/no placement`);
      else {
        if (!(spot.yes && spot.no) && !spot.echo) out.push(`${where}: the answer has nowhere to show`);
        if (field.detailLabel && !spot.detail) out.push(`${where}: the paper has a details line with no place`);
      }
    } else if (field.type === "scale") {
      if (spot.kind !== "scale" || spot.centers.length !== 11) out.push(`${where}: needs a 0–10 scale`);
    } else if (field.type === "table") {
      if (spot.kind !== "table") out.push(`${where}: needs a table placement`);
      else {
        for (const row of field.rows) {
          for (const column of field.columns) {
            const cell = spot.cells[row.key]?.[column.key];
            out.push(
              ...scalarProblems(`${where}.${row.key}.${column.key}`, { type: column.options ? "choice" : "text", options: column.options }, cell),
            );
          }
        }
      }
    } else if (field.type === "repeat") {
      if (spot.kind !== "repeat") out.push(`${where}: needs a repeat placement`);
      else {
        if (field.perSheet !== undefined && spot.slots.length !== field.perSheet) {
          out.push(`${where}: ${spot.slots.length} slots for ${field.perSheet} to a sheet`);
        }
        spot.slots.forEach((slot, i) => {
          for (const sub of field.fields) out.push(...scalarProblems(`${where}[slot ${i}].${sub.key}`, sub, slot[sub.key]));
        });
      }
    } else if (spot.kind === "yesno" || spot.kind === "scale" || spot.kind === "table" || spot.kind === "repeat") {
      out.push(`${where}: wrong kind of placement`);
    } else {
      out.push(...scalarProblems(where, field, spot));
    }
  }
  const known = new Set(answerFields(def).map((f) => f.key));
  out.push(...Object.keys(layout.fields).filter((k) => !known.has(k)).map((k) => `${def.type}.${k}: layout for a field that does not exist`));
  return out;
}

/** Every rectangle and rule in a placement, wherever it is nested. */
function shapes(node: unknown, found: (Rect | Rule)[] = []): (Rect | Rule)[] {
  if (Array.isArray(node)) node.forEach((n) => shapes(n, found));
  else if (typeof node === "object" && node !== null) {
    if ("x0" in node && "x1" in node) found.push(node as Rect | Rule);
    else Object.values(node).forEach((n) => shapes(n, found));
  }
  return found;
}

describe("clinical form PDF layouts", () => {
  it.each(CLINICAL_FORMS.map((f) => [f.type, f] as const))("%s: every answer field has a place on the paper", (_type, def) => {
    expect(layoutProblems(def)).toEqual([]);
  });

  // The check above is only worth something if it fails for a gap.
  it("notices a field, option or cell that has no place", () => {
    const def = CLINICAL_FORMS.find((f) => f.type === "physio_assessment")!;
    const added: ClinicalFormDefinition = {
      ...def,
      sections: [...def.sections, { key: "x", title: "x", fields: [{ key: "newField", label: "New", type: "text" }] }],
    };
    expect(layoutProblems(added)).toEqual(["physio_assessment.newField: no layout entry"]);
    const built: ClinicalFormDefinition = {
      ...def,
      sections: def.sections.map((s) => ({
        ...s,
        fields: s.fields.map((f) => (f.key === "built" && f.type === "multi" ? { ...f, options: [...f.options, "Other"] } : f)),
      })),
    };
    expect(layoutProblems(built)).toEqual(['physio_assessment.built: no mark for "Other"']);
  });

  it("keeps every mark, line and box on an A4 page", () => {
    for (const [type, layout] of Object.entries(FORM_LAYOUTS)) {
      for (const shape of shapes([layout.fields, layout.uhid, layout.guestName ?? []])) {
        const ys = "y" in shape ? [shape.y] : [shape.y0, shape.y1];
        const label = `${type} ${JSON.stringify(shape)}`;
        expect(shape.x0 >= 0 && shape.x1 <= 595.28 && shape.x1 > shape.x0, label).toBe(true);
        expect(ys.every((y) => y >= 0 && y <= 841.89) && (ys.length === 1 || ys[1] > ys[0]), label).toBe(true);
      }
    }
  });

  it("has a template page for every page of every layout", async () => {
    for (const layout of Object.values(FORM_LAYOUTS)) {
      for (const { file, index } of layout.pages) {
        expect(await pagesOf(readAsset("templates", file)), file).toBeGreaterThan(index);
      }
    }
  });
});

// ---------------------------------------------------------------------------
// Rendering
// ---------------------------------------------------------------------------

/** Every "path" a fully filled form has to account for. */
function expectedPaths(def: ClinicalFormDefinition, answers: ClinicalAnswers): string[] {
  const out: string[] = [];
  const options = (path: string, value: unknown) => {
    if (Array.isArray(value)) value.forEach((o) => out.push(`${path}=${o}`));
    else if (value !== "") out.push(path);
  };
  for (const field of answerFields(def)) {
    const value = answers[field.key];
    if (field.type === "multi") options(field.key, value);
    else if (field.type === "yesno") {
      const v = value as { answer: string; detail: string };
      out.push(`${field.key}=${v.answer}`);
      if (v.detail) out.push(`${field.key}.detail`);
    } else if (field.type === "table") {
      for (const row of field.rows) {
        for (const column of field.columns) {
          const cell = (value as Record<string, Record<string, string>>)[row.key][column.key];
          out.push(column.options ? `${field.key}.${row.key}.${column.key}=${cell}` : `${field.key}.${row.key}.${column.key}`);
        }
      }
    } else if (field.type === "repeat") {
      (value as Record<string, string | string[]>[]).forEach((item, i) => {
        for (const sub of field.fields) options(`${field.key}[${i}].${sub.key}`, item[sub.key]);
      });
    } else out.push(field.key);
  }
  return out;
}

describe("clinical form PDFs", () => {
  it.each(CLINICAL_FORMS.map((f) => [f.type, f] as const))(
    "%s: prints every answer of a fully filled form",
    async (type, def) => {
      const answers = fullSample(type);
      const result = await buildClinicalFormPdf(type, answers, SAMPLE_CONTEXT);
      const expected = expectedPaths(def, answers);
      expect(expected.filter((p) => !result.printed.has(p))).toEqual([]);
      expect(await pagesOf(result.bytes)).toBe(result.pageCount);
    },
    TIMEOUT,
  );

  it.each(CLINICAL_FORMS.map((f) => [f.type] as const))(
    "%s: no answers gives the blank paper form",
    async (type) => {
      const bytes = await renderClinicalFormPdf(type, {}, { guestName: "", uhid: null });
      expect(await pagesOf(bytes)).toBe(BLANK_PAGES[type]);
    },
    TIMEOUT,
  );

  it(
    "adds sheets for lists longer than one, and only then",
    async () => {
      // form, list, a sub-field of it, how many items, pages expected
      const cases: [ClinicalFormType, string, string, number, number][] = [
        ["therapy_chart", "days", "specialInstructions", 0, 1],
        ["therapy_chart", "days", "specialInstructions", 4, 1],
        ["therapy_chart", "days", "specialInstructions", 5, 2],
        ["therapy_chart", "days", "specialInstructions", 11, 3],
        ["daily_follow_up", "entries", "weight", 4, 1],
        ["daily_follow_up", "entries", "weight", 9, 3],
        ["physio_progression", "sessions", "sessionName", 10, 1],
        ["physio_progression", "sessions", "sessionName", 23, 3],
        ["physio_assessment", "motor", "muscleTesting", 3, 4],
        ["physio_assessment", "motor", "muscleTesting", 4, 5],
        ["physio_assessment", "motor", "muscleTesting", 7, 6],
      ];
      for (const [type, key, sub, count, pages] of cases) {
        const items = Array.from({ length: count }, (_, i) => ({ [sub]: `Item ${i + 1}` }));
        const result = await buildClinicalFormPdf(type, { [key]: items }, SAMPLE_CONTEXT);
        expect(result.pageCount, `${type} with ${count}`).toBe(pages);
        expect(result.continuation, `${type} with ${count}`).toEqual([]);
        const missing = items.map((_, i) => `${key}[${i}].${sub}`).filter((path) => !result.printed.has(path));
        expect(missing, `${type} with ${count}`).toEqual([]);
      }
    },
    TIMEOUT,
  );

  it(
    "renders partly filled forms",
    async () => {
      for (const def of CLINICAL_FORMS) {
        const bytes = await renderClinicalFormPdf(def.type, partialSample(def.type), { guestName: "Partly Filled", uhid: null });
        expect(await pagesOf(bytes), def.type).toBeGreaterThanOrEqual(BLANK_PAGES[def.type]);
      }
    },
    TIMEOUT,
  );
});

describe("nothing is silently lost", () => {
  it(
    "continues long text on an added page, keeping its end",
    async () => {
      const result = await buildClinicalFormPdf("therapy_consent", { chiefComplaint: `${LONG_TEXT} THE-LAST-WORD` }, SAMPLE_CONTEXT);
      expect(result.pageCount).toBeGreaterThan(1);
      expect(result.continuation).toHaveLength(1);
      expect(result.continuation[0].heading).toBe("Chief complaint (continued from page 1)");
      expect(result.continuation[0].body.endsWith("THE-LAST-WORD")).toBe(true);
    },
    TIMEOUT,
  );

  it(
    "names the list item that ran over, and continues a repeated sheet's header only once",
    async () => {
      const days = Array.from({ length: 6 }, (_, i) => ({ date: `2026-12-0${i + 1}`, specialInstructions: i === 5 ? LONG_TEXT : "" }));
      const result = await buildClinicalFormPdf("therapy_chart", { guestName: LONG_TEXT, days }, SAMPLE_CONTEXT);
      expect(result.continuation.map((c) => c.heading)).toEqual([
        "Guest name (continued from page 1)",
        "Day 6, 06/12/2026 — Special instructions (continued from page 2)",
      ]);
    },
    TIMEOUT,
  );

  it(
    "lists answers that have no place on the paper",
    async () => {
      const result = await buildClinicalFormPdf(
        "acupuncture_consent",
        {
          retiredField: "kept from an older version",
          epilepsy: { answer: "yes", detail: "controlled since 2020" },
          hadBefore: { answer: "perhaps", detail: "" },
        } as unknown as ClinicalAnswers,
        SAMPLE_CONTEXT,
      );
      const all = result.continuation.map((c) => `${c.heading} | ${c.body}`).join("\n");
      expect(all).toContain("kept from an older version");
      expect(all).toContain("controlled since 2020");
      expect(all).toContain("perhaps");
    },
    TIMEOUT,
  );

  it(
    "lists options, table cells and item keys the definition does not know",
    async () => {
      const result = await buildClinicalFormPdf(
        "physio_assessment",
        {
          built: ["Mesomorphic", "Athletic"],
          reflexes: { btr: { right: "3+", comments: "brisk" }, jaw: { right: "+" } },
          motor: [{ muscleTesting: "4/5", grip: "weak grip" }],
          painPre: "eleven",
        },
        SAMPLE_CONTEXT,
      );
      const all = result.continuation.map((c) => `${c.heading} | ${c.body}`).join("\n");
      for (const lost of ["Athletic", "3+", "jaw", "weak grip"]) expect(all).toContain(lost);
      // The pre-treatment score has its own ruled line, so it is written there.
      expect(result.printed.has("painPre")).toBe(true);
    },
    TIMEOUT,
  );

  it(
    "survives answers stored in the wrong shape",
    async () => {
      const wrong = [null, 7, true, "text", ["a", 1, null], { nested: { deeper: ["x"] } }, [{ date: 5 }, "loose"]];
      for (const def of CLINICAL_FORMS) {
        for (const value of wrong) {
          const answers = Object.fromEntries(answerFields(def).map((f) => [f.key, value])) as unknown as ClinicalAnswers;
          await expect(renderClinicalFormPdf(def.type, answers, SAMPLE_CONTEXT), `${def.type} ${JSON.stringify(value)}`).resolves.toBeDefined();
        }
      }
    },
    TIMEOUT,
  );

  it("refuses answers that are not an object rather than printing a blank form", async () => {
    for (const bad of [null, "x", []]) {
      await expect(renderClinicalFormPdf("therapy_consent", bad as unknown as ClinicalAnswers, SAMPLE_CONTEXT)).rejects.toThrow();
    }
  });
});

describe("fitting text", () => {
  const measure = (text: string, size: number) => text.length * size * 0.5;
  const slots = (widths: number[]) => (): Slot[] => widths.map((width, i) => ({ x: 0, width, baseline: 20 * (i + 1) }));
  const letters = (s: string) => s.replace(/[\s;…]/g, "");

  it("shrinks before it continues", () => {
    const fitted = fitText("alpha bravo charlie delta", slots([100]), 10, 7, measure);
    expect(fitted.overflow).toBeUndefined();
    expect(fitted.size).toBeLessThan(10);
  });

  it("loses no letter between the lines and the continuation", () => {
    const text = `${LONG_TEXT}\n${"x".repeat(300)}\nlast line`;
    for (const widths of [[400, 400, 400], [60, 400], [150], [30, 30], [8]]) {
      const fitted = fitText(text, slots(widths), 9, 7, measure);
      const onPage = fitted.lines.map((l) => l.text).join(" ");
      expect(fitted.mark?.text).toMatch(/^\((continued|cont\.)\)$/);
      const total = letters(onPage) + letters(fitted.overflow ?? "");
      expect(total, JSON.stringify(widths)).toBe(letters(text));
      for (const line of fitted.lines) expect(measure(line.text, line.size)).toBeLessThanOrEqual(400);
    }
  });
});

describe("characters", () => {
  const unprintable = (s: string) => cleanText(s).unprintable;

  it("keeps Latin, rupee, Devanagari and Telugu, spells out symbols, and marks the rest", () => {
    expect(cleanText("Trē ₹500 “ok” नमस्ते నమస్తే").unprintable).toEqual([]);
    expect(cleanText("BP ≥ 140 → review ✓").text).toBe("BP >= 140 -> review [tick]");
    expect(cleanText("a😀b 中").text).toBe("a[?]b [?]");
    expect(unprintable("a😀b 中")).toEqual(["U+1F600", "U+4E2D"]);
  });

  // fontkit needs a global it does not ship, and crashes on a blank anchor in
  // the Telugu font ("శ్రీ", "క్రి"). Either failure turns whole words into "?".
  it(
    "shapes Hindi and Telugu, including the clusters fontkit trips on",
    async () => {
      const result = await buildClinicalFormPdf(
        "therapy_consent",
        {
          name: "శ్రీ శ్రీనివాస్ క్రిష్ణ గ్రీష్మ స్త్రీ క్షమించండి",
          chiefComplaint: "श्रीमती प्रिया, पीठ में दर्द है। क्रिया र्क फ़िर",
        },
        { guestName: "డాక్టర్ శ్రీ", uhid: null },
      );
      expect(result.continuation).toEqual([]);
    },
    TIMEOUT,
  );

  it(
    "never throws on unusual text in any field of any form",
    async () => {
      for (const def of CLINICAL_FORMS) {
        const ctx = { guestName: AWKWARD_TEXT, uhid: "TREH-20261201000042" };
        await expect(renderClinicalFormPdf(def.type, stressSample(def.type, AWKWARD_TEXT), ctx), def.type).resolves.toBeDefined();
      }
    },
    TIMEOUT,
  );

  it(
    "never throws on random code points, lone surrogates or broken Indic sequences",
    async () => {
      // A fixed seed, so a failure can be reproduced.
      let seed = 20261201;
      const random = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
      const ranges: [number, number][] = [
        [0, 0x24f], [0x300, 0x36f], [0x590, 0x6ff], [0x900, 0x97f], [0x900, 0x97f], [0xc00, 0xc7f], [0xc00, 0xc7f],
        [0x2000, 0x23ff], [0xd800, 0xdfff], [0xe000, 0xe0ff], [0xfe00, 0xffff], [0x1f000, 0x1faff], [0x20, 0x20], [0x94d, 0x94d], [0xc4d, 0xc4d], [0x200c, 0x200d],
      ];
      const noise = (length: number) =>
        Array.from({ length }, () => {
          const [lo, hi] = ranges[random(ranges.length)];
          return String.fromCodePoint(lo + random(hi - lo + 1));
        }).join("");
      for (let i = 0; i < 40; i++) {
        const answers: ClinicalAnswers = { name: noise(30), chiefComplaint: noise(600), therapyNotes: noise(200) };
        await expect(renderClinicalFormPdf("therapy_consent", answers, { guestName: noise(20), uhid: noise(10) }), `round ${i}`).resolves.toBeDefined();
      }
    },
    TIMEOUT,
  );

  it(
    "copes with a very long single word and very long notes",
    async () => {
      const answers = { chiefComplaint: "a".repeat(60_000), therapyNotes: LONG_TEXT.repeat(10) };
      const result = await buildClinicalFormPdf("therapy_consent", answers, SAMPLE_CONTEXT);
      expect(result.pageCount).toBeGreaterThan(2);
    },
    TIMEOUT,
  );

  it("prints stored dates day first", () => {
    expect(printDate("2026-12-01")).toBe("01/12/2026");
    expect(printDate("early December")).toBe("early December");
  });
});
