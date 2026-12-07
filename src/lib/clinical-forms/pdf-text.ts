/**
 * Text for the clinical-form PDFs: which font draws which character, what
 * happens to a character no font can draw, and shaping.
 *
 * pdf-lib's standard fonts only draw WinAnsi and throw on anything else, so the
 * forms embed Noto Sans (Latin, ₹, "Trē") with Noto Sans Devanagari and Noto
 * Sans Telugu beside it. A character none of them has is printed as a visible
 * mark and reported, never dropped and never allowed to throw.
 */
import fs from "node:fs";
import path from "node:path";
// @pdf-lib/fontkit's Devanagari and Telugu shaper expects this global and does
// not ship it; without it every Indic word fails to shape. Keep it first.
import "regenerator-runtime/runtime";
import fontkit from "@pdf-lib/fontkit";
import {
  PDFHexString,
  beginText,
  endText,
  popGraphicsState,
  pushGraphicsState,
  setFillingColor,
  setFontAndSize,
  setTextMatrix,
  showText,
  type Color,
  type PDFDocument,
  type PDFFont,
  type PDFName,
  type PDFPage,
} from "pdf-lib";

/**
 * Where the templates and fonts live. Read with fs from the working directory,
 * which is the repo root in development and the standalone root in the
 * production image (next.config.mjs traces both folders into it).
 */
export const ASSET_ROOT = path.join(process.cwd(), "src", "lib", "clinical-forms");

const assetCache = new Map<string, Uint8Array>();

export function readAsset(folder: "templates" | "fonts", file: string): Uint8Array {
  const full = path.join(ASSET_ROOT, folder, file);
  let bytes = assetCache.get(full);
  if (!bytes) {
    bytes = fs.readFileSync(full);
    assetCache.set(full, bytes);
  }
  return bytes;
}

type FontKey = "latin" | "devanagari" | "telugu";

const FONT_FILES: Record<FontKey, string> = {
  latin: "NotoSans-Regular.ttf",
  devanagari: "NotoSansDevanagari-Regular.ttf",
  telugu: "NotoSansTelugu-Regular.ttf",
};

/**
 * OpenType features to try, in order. A fresh object each time: fontkit writes
 * every feature it plans back into the object it is given, which would force
 * one script's features on the next word.
 *
 * Ligatures off, because pdf-lib cannot map a ligature glyph back to its
 * letters and "fi" would vanish from search and copy. The second set is for a
 * fontkit crash on a blank anchor in Noto Sans Telugu, hit by clusters as
 * common as "శ్రీ": without above/below-base mark positioning they shape.
 */
const FEATURE_SETS = [() => ({ liga: false }), () => ({ liga: false, abvm: false, blwm: false })];

type Kit = ReturnType<typeof fontkit.create>;

const kitCache = new Map<FontKey, Kit>();
function kitFor(key: FontKey): Kit {
  let kit = kitCache.get(key);
  if (!kit) {
    kit = fontkit.create(readAsset("fonts", FONT_FILES[key]) as Buffer);
    kitCache.set(key, kit);
  }
  return kit;
}

const has = (key: FontKey, cp: number) => kitFor(key).hasGlyphForCodePoint(cp);

/** Meaning-preserving spellings for symbols Noto Sans lacks. */
const SUBSTITUTES: Record<string, string> = {
  "≥": ">=",
  "≤": "<=",
  "→": "->",
  "⇒": "=>",
  "➔": "->",
  "➜": "->",
  "➡": "->",
  "←": "<-",
  "↔": "<->",
  "↑": "(up)",
  "⬆": "(up)",
  "↓": "(down)",
  "⬇": "(down)",
  "✓": "[tick]",
  "✔": "[tick]",
  "✅": "[tick]",
  "☑": "[tick]",
  "✗": "[x]",
  "✘": "[x]",
  "❌": "[x]",
  "☐": "[ ]",
  "≈": "~",
  "∼": "~",
  "≠": "!=",
  "●": "•",
  "▪": "•",
  "◦": "•",
  "■": "•",
  "‣": "•",
  "►": "->",
  "➤": "->",
};

/** What is printed where a character cannot be. */
export const UNPRINTABLE = "[?]";

/** Characters with nothing to print: removing them loses nothing. */
const INVISIBLE = /[\u00ad\u200b\u200e\u200f\u202a-\u202e\u2060\u2066-\u2069\ufe00-\ufe0f\ufeff]/g;
// eslint-disable-next-line no-control-regex
const CONTROLS = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g;

const isDevanagari = (cp: number) => (cp >= 0x0900 && cp <= 0x097f) || (cp >= 0xa8e0 && cp <= 0xa8ff) || (cp >= 0x1cd0 && cp <= 0x1cff);
const isTelugu = (cp: number) => cp >= 0x0c00 && cp <= 0x0c7f;
const isJoiner = (cp: number) => cp === 0x200c || cp === 0x200d || cp === 0x25cc;

function fontForCodePoint(cp: number, ch: string, previous: FontKey | null): FontKey | null {
  if (isDevanagari(cp)) return has("devanagari", cp) ? "devanagari" : null;
  if (isTelugu(cp)) return has("telugu", cp) ? "telugu" : null;
  // A joiner or combining mark belongs to the letter before it, or the
  // cluster would be split across two fonts and shaped as two.
  if (previous && (isJoiner(cp) || /\p{M}/u.test(ch)) && has(previous, cp)) return previous;
  if (has("latin", cp)) return "latin";
  if (has("devanagari", cp)) return "devanagari";
  if (has("telugu", cp)) return "telugu";
  return null;
}

const segmenter = new Intl.Segmenter("en", { granularity: "grapheme" });
export const graphemes = (s: string): string[] => Array.from(segmenter.segment(s), (g) => g.segment);

const printable = (s: string) => Array.from(s).every((c) => fontForCodePoint(c.codePointAt(0)!, c, "latin") !== null);

const codePoints = (s: string) =>
  Array.from(s, (c) => `U+${c.codePointAt(0)!.toString(16).toUpperCase().padStart(4, "0")}`).join(" ");

export interface CleanText {
  /** Safe to measure and draw; "\n" marks the writer's own line breaks. */
  text: string;
  /** Each thing that had to be replaced by UNPRINTABLE, as "U+1F600". */
  unprintable: string[];
}

export function cleanText(raw: string): CleanText {
  const normalised = raw
    .normalize("NFC")
    .replace(/\r\n?|[\u2028\u2029\u000b\u000c]/g, "\n")
    .replace(/\t/g, " ")
    .replace(INVISIBLE, "")
    .replace(CONTROLS, "");
  const unprintable: string[] = [];
  let out = "";
  for (const g of graphemes(normalised)) {
    if (g === "\n" || g === " ") {
      out += g;
    } else if (printable(g)) {
      out += g;
    } else if (SUBSTITUTES[g]) {
      out += SUBSTITUTES[g];
    } else if (printable(g.normalize("NFKC"))) {
      out += g.normalize("NFKC");
    } else {
      out += UNPRINTABLE;
      unprintable.push(codePoints(g));
    }
  }
  return { text: out, unprintable };
}

interface Run {
  font: FontKey;
  text: string;
}

function runsOf(text: string): Run[] {
  const runs: Run[] = [];
  let previous: FontKey | null = null;
  for (const ch of Array.from(text)) {
    // cleanText has already replaced what no font has; this is the backstop.
    const found = fontForCodePoint(ch.codePointAt(0)!, ch, previous);
    const font: FontKey = found ?? "latin";
    const c = found ? ch : "?";
    const last = runs[runs.length - 1];
    if (last && last.font === font) last.text += c;
    else runs.push({ font, text: c });
    previous = font;
  }
  return runs;
}

/** Draws mixed-script text into one PDF document. */
export class TextPainter {
  private fonts = new Map<FontKey, PDFFont>();
  private pageKeys = new WeakMap<PDFPage, Map<PDFFont, PDFName>>();
  private layouts = new Map<string, ReturnType<Kit["layout"]> | null>();

  private constructor() {}

  /**
   * Embeds only the scripts that `texts` actually use — whole, not subset:
   * @pdf-lib/fontkit's subsetter writes these TrueType files with most glyphs
   * missing, and does so without an error, so the text simply does not appear.
   */
  static async create(doc: PDFDocument, texts: readonly string[]): Promise<TextPainter> {
    doc.registerFontkit(fontkit);
    const painter = new TextPainter();
    const needed = new Set<FontKey>(["latin"]);
    for (const t of texts) for (const r of runsOf(cleanText(t).text.replace(/\n/g, " "))) needed.add(r.font);
    for (const key of Array.from(needed)) {
      // Not subset, so a glyph's id in the PDF is its id in the font: draw()
      // relies on that to write exactly the glyphs it measured.
      painter.fonts.set(key, await doc.embedFont(readAsset("fonts", FONT_FILES[key]), { subset: false }));
    }
    return painter;
  }

  /**
   * cleanText, plus the one failure only shaping can reveal. Everything drawn
   * should come through here, so that whatever is replaced is also reported.
   */
  prepare(raw: string): CleanText {
    const { text, unprintable } = cleanText(raw);
    const lines = text.split("\n").map((line) =>
      runsOf(line)
        .map((run) => {
          // Only the Indic shapers can fail, and laying out a long Latin run
          // just to find that out would be wasted work.
          if (this.fonts.has(run.font) && (run.font === "latin" || this.shape(run))) return run.text;
          unprintable.push(codePoints(run.text));
          return UNPRINTABLE;
        })
        .join(""),
    );
    return { text: lines.join("\n"), unprintable };
  }

  private shape(run: Run) {
    const cacheKey = `${run.font}\u0000${run.text}`;
    let layout = this.layouts.get(cacheKey);
    if (layout === undefined) {
      layout = null;
      for (const features of FEATURE_SETS) {
        try {
          layout = kitFor(run.font).layout(run.text, features() as never);
          break;
        } catch {
          // A shaping engine bug on some unusual sequence must not lose the
          // form; if every set fails, prepare() reports the word.
        }
      }
      this.layouts.set(cacheKey, layout);
    }
    return layout;
  }

  /** The runs to draw, with any run that cannot be shaped or has no embedded
   *  font turned into visible question marks. */
  private drawable(text: string): Run[] {
    return runsOf(text).map((run) =>
      this.fonts.has(run.font) && this.shape(run) ? run : { font: "latin", text: UNPRINTABLE },
    );
  }

  width(text: string, size: number): number {
    let units = 0;
    for (const run of this.drawable(text)) {
      const scale = size / kitFor(run.font).unitsPerEm;
      for (const p of this.shape(run)!.positions) units += p.xAdvance * scale;
    }
    return units;
  }

  /**
   * One line of text with its baseline at `baseline`, measured from the TOP of
   * the page (the way pdftotext reports the templates).
   *
   * Written glyph by glyph where the font moves one, because pdf-lib's drawText
   * ignores those offsets and Indic vowel signs would land beside the letter.
   */
  draw(page: PDFPage, text: string, x: number, baseline: number, size: number, color: Color): void {
    if (!text) return;
    const y = page.getHeight() - baseline;
    let cursor = x;
    for (const run of this.drawable(text)) {
      const font = this.fonts.get(run.font)!;
      const layout = this.shape(run)!;
      const kit = kitFor(run.font);
      const scale = size / kitFor(run.font).unitsPerEm;
      const ops = [pushGraphicsState(), beginText(), setFillingColor(color), setFontAndSize(this.fontKey(page, font), size)];
      let chunk = "";
      let chunkX = cursor;
      let chunkY = y;
      const flush = () => {
        if (!chunk) return;
        ops.push(setTextMatrix(1, 0, 0, 1, chunkX, chunkY), showText(PDFHexString.of(chunk)));
        chunk = "";
      };
      layout.positions.forEach((pos, i) => {
        const shifted = pos.xOffset !== 0 || pos.yOffset !== 0;
        if (shifted) flush();
        if (!chunk) {
          chunkX = cursor + pos.xOffset * scale;
          chunkY = y + pos.yOffset * scale;
        }
        const glyph = layout.glyphs[i];
        chunk += glyph.id.toString(16).padStart(4, "0");
        // The viewer advances by the width pdf-lib recorded for the glyph, and
        // it records none for a conjunct or other glyph no single character
        // maps to. After one of those, or after kerning or a moved mark, the
        // next glyph is placed explicitly.
        const hasRecordedWidth = glyph.codePoints.length === 1 && kit.glyphForCodePoint(glyph.codePoints[0]).id === glyph.id;
        if (shifted || !hasRecordedWidth || pos.xAdvance !== glyph.advanceWidth) flush();
        cursor += pos.xAdvance * scale;
      });
      flush();
      ops.push(endText(), popGraphicsState());
      page.pushOperators(...ops);
    }
  }

  private fontKey(page: PDFPage, font: PDFFont): PDFName {
    let keys = this.pageKeys.get(page);
    if (!keys) {
      keys = new Map();
      this.pageKeys.set(page, keys);
    }
    let key = keys.get(font);
    if (!key) {
      key = page.node.newFontDictionary("ClinicalText", font.ref);
      keys.set(font, key);
    }
    return key;
  }
}
