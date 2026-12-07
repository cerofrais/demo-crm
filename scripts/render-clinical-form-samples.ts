/**
 * Render sample PDFs of every clinical form, to check placement by eye after
 * changing a layout or a template. Invented data only; needs no database.
 *
 *   npx tsx scripts/render-clinical-form-samples.ts <output folder>
 *
 * Writes <type>.pdf (every field filled), partial/<type>.pdf, blank/<type>.pdf
 * and stress/<type>.pdf. Turn pages into images with
 * `pdftoppm -r 110 -png <file>.pdf <prefix>`.
 */
import fs from "node:fs";
import path from "node:path";
import { CLINICAL_FORMS } from "../src/lib/clinical-forms/definitions";
import { buildClinicalFormPdf } from "../src/lib/clinical-forms/pdf";
import { AWKWARD_TEXT, LONG_TEXT, SAMPLE_CONTEXT, fullSample, partialSample, stressSample } from "../src/lib/clinical-forms/pdf-sample";

async function main() {
  const out = process.argv[2];
  if (!out) throw new Error("Usage: npx tsx scripts/render-clinical-form-samples.ts <output folder>");
  const variants = {
    ".": (type: (typeof CLINICAL_FORMS)[number]["type"]) => [fullSample(type), SAMPLE_CONTEXT] as const,
    partial: (type: (typeof CLINICAL_FORMS)[number]["type"]) =>
      [partialSample(type), { guestName: "Partly Filled Sample", uhid: null }] as const,
    blank: () => [{}, { guestName: "", uhid: null }] as const,
    stress: (type: (typeof CLINICAL_FORMS)[number]["type"]) =>
      [stressSample(type, `${AWKWARD_TEXT} ${LONG_TEXT}`.slice(0, 700)), SAMPLE_CONTEXT] as const,
  };
  for (const [folder, input] of Object.entries(variants)) {
    fs.mkdirSync(path.join(out, folder), { recursive: true });
    for (const def of CLINICAL_FORMS) {
      const [answers, ctx] = input(def.type);
      const result = await buildClinicalFormPdf(def.type, answers, ctx);
      fs.writeFileSync(path.join(out, folder, `${def.type}.pdf`), result.bytes);
      console.log(
        `${folder}/${def.type}: ${result.pageCount} pages, ${Math.round(result.bytes.length / 1024)} KB, ${result.continuation.length} continued`,
      );
      if (folder === ".") for (const entry of result.continuation) console.log(`    - ${entry.heading}`);
    }
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
