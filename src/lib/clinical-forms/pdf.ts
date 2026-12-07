/**
 * A saved clinical form as a PDF: the answers stamped onto the retreat's own
 * blank paper form (./templates), so the printout is the form staff already
 * know and the guest can sign it.
 *
 * The rule everything here follows: nothing recorded is silently lost. Text
 * that does not fit its space runs on to a continuation page; a list longer
 * than a sheet gets more sheets; an answer with no printed place (an option
 * since renamed, a note on a question with no note line) is listed on the
 * continuation page; a character no font can draw is marked and named there.
 * Signature lines are always left empty — they are signed in ink.
 */
import { PDFDocument, PageSizes, rgb, type PDFPage } from "pdf-lib";
import {
  clinicalFormDefinition,
  type ClinicalAnswers,
  type ClinicalField,
  type ClinicalFormDefinition,
  type ClinicalFormType,
  type ClinicalPrintContext,
  type SubField,
} from "./definitions";
import { fitText, type Slot } from "./pdf-flow";
import { FORM_LAYOUTS } from "./pdf-layouts";
import type {
  DatePartsSpot,
  FormLayout,
  Mark,
  MarksSpot,
  Placement,
  Rect,
  ScalarSpot,
  ScaleSpot,
  Stamp,
  TextSpot,
  YesNoSpot,
} from "./pdf-layout-types";
import { TextPainter, UNPRINTABLE, readAsset } from "./pdf-text";

/** Blue-black, so what was filled in reads apart from what was printed. */
const INK = rgb(0.04, 0.13, 0.47);
const BLACK = rgb(0.12, 0.12, 0.12);
const GREY = rgb(0.4, 0.4, 0.4);
const WHITE = rgb(1, 1, 1);
/** How far above a ruled line the writing sits, so descenders clear it. */
const RULE_GAP = 2.8;

/** An answer, or part of one, printed on a continuation page. */
export interface ContinuationEntry {
  heading: string;
  body: string;
}

export interface ClinicalPdfResult {
  bytes: Uint8Array;
  /** What went to the continuation pages. */
  continuation: ContinuationEntry[];
  /**
   * Every answer that was put on the form itself or the continuation pages, as
   * "field", "field=Option", "field.row.column" or "field[3].sub". The test
   * suite checks a full form against the definitions with this.
   */
  printed: Set<string>;
  pageCount: number;
}

// ---------------------------------------------------------------------------
// Reading stored answers
// ---------------------------------------------------------------------------

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

const isEmpty = (v: unknown): boolean =>
  v === null ||
  v === undefined ||
  v === "" ||
  (Array.isArray(v) && v.every(isEmpty)) ||
  (isRecord(v) && Object.values(v).every(isEmpty));

/** Any stored value as readable text, for the continuation page. */
function describe(value: unknown): string {
  if (Array.isArray(value)) return value.filter((v) => !isEmpty(v)).map(describe).join(isRecord(value[0]) ? "\n" : ", ");
  if (isRecord(value)) {
    return Object.entries(value)
      .filter(([, v]) => !isEmpty(v))
      .map(([k, v]) => `${k}: ${describe(v)}`)
      .join("; ");
  }
  return value === null || value === undefined ? "" : String(value);
}

/** yyyy-mm-dd → [dd, mm, yyyy]; null for anything else. */
function dateParts(value: string): [string, string, string] | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value.trim());
  return m ? [m[3], m[2], m[1]] : null;
}

export function printDate(value: string): string {
  const parts = dateParts(value);
  return parts ? parts.join("/") : value;
}

function everyString(value: unknown, into: string[]): void {
  if (typeof value === "string") into.push(value);
  else if (Array.isArray(value)) value.forEach((v) => everyString(v, into));
  else if (isRecord(value)) {
    for (const [k, v] of Object.entries(value)) {
      into.push(k);
      everyString(v, into);
    }
  }
}

// ---------------------------------------------------------------------------
// Drawing
// ---------------------------------------------------------------------------

/** One output page and its number in the finished document. */
interface Sheet {
  page: PDFPage;
  number: number;
}

/** What is being written: `path` for the printed record, `label` for people. */
interface Target {
  path: string;
  label: string;
}

class FormWriter {
  readonly continuation: ContinuationEntry[] = [];
  readonly printed = new Set<string>();
  /** Header fields are drawn on every repeated sheet but continued only once. */
  private continued = new Set<string>();
  private unprintable = new Map<string, Set<string>>();

  constructor(readonly painter: TextPainter) {}

  /** Cleans text, remembering what had to be replaced and where. */
  clean(raw: string, label: string): string {
    const { text, unprintable } = this.painter.prepare(raw);
    if (unprintable.length) {
      const codes = this.unprintable.get(label) ?? new Set<string>();
      unprintable.forEach((c) => codes.add(c));
      this.unprintable.set(label, codes);
    }
    return text;
  }

  /** Something with no place on the form. */
  aside(target: Target, heading: string, body: string): void {
    const key = `aside:${target.path}:${body}`;
    this.printed.add(target.path);
    if (this.continued.has(key)) return;
    this.continued.add(key);
    this.continuation.push({ heading: this.clean(heading, target.label), body: this.clean(body, target.label) });
  }

  noteUnprintable(): void {
    if (!this.unprintable.size) return;
    this.continuation.push({
      heading: `Characters that could not be printed (shown as ${UNPRINTABLE}). The record in the CRM holds them.`,
      body: Array.from(this.unprintable, ([label, codes]) => `${label}: ${Array.from(codes).join(", ")}`).join("\n"),
    });
  }

  text(sheet: Sheet, spot: TextSpot, raw: string, target: Target): void {
    const text = this.clean(raw, target.label);
    if (!text.trim()) return;
    const defaults = spot.kind === "lines" ? { size: 9, min: 7 } : { size: 8.5, min: 6.5 };
    const size = spot.size ?? defaults.size;
    const min = Math.min(spot.min ?? defaults.min, size);
    const fitted = fitText(text, (s) => slotsOf(spot, s), size, min, (t, s) => this.painter.width(t, s));

    // Centring is decided once the number of lines is known.
    let drop = 0;
    if (spot.kind === "box" && spot.valign === "middle" && fitted.lines.length && !fitted.mark) {
      const used = Math.max(...fitted.lines.map((l) => l.baseline)) - fitted.lines[0].baseline + fitted.size * 1.1;
      drop = Math.max(0, (spot.box.y1 - spot.box.y0 - used) / 2 - 0.5);
    }
    for (const line of fitted.lines) {
      const centred =
        spot.kind === "box" && spot.align === "center"
          ? Math.max(0, (spot.box.x1 - spot.box.x0 - this.painter.width(line.text, line.size)) / 2)
          : 0;
      this.painter.draw(sheet.page, line.text, line.x + centred, line.baseline + drop, line.size, INK);
    }
    if (fitted.mark) {
      this.painter.draw(sheet.page, fitted.mark.text, fitted.mark.x, fitted.mark.baseline, fitted.mark.size, INK);
    }
    this.printed.add(target.path);
    if (fitted.overflow && !this.continued.has(target.path)) {
      this.continued.add(target.path);
      this.continuation.push({ heading: `${target.label} (continued from page ${sheet.number})`, body: fitted.overflow });
    }
  }

  /** A value that must stay in one piece in its place: shrunk as far as needed. */
  stamp(sheet: Sheet, stamp: Stamp, value: string, label: string): void {
    const caption = stamp.caption ?? "";
    const text = this.clean(`${caption}${value}`, label).replace(/\n/g, " ");
    const width = stamp.box.x1 - stamp.box.x0;
    let size = 8.5;
    while (size > 4.5 && this.painter.width(text, size) > width) size -= 0.25;
    if (this.painter.width(text, size) > width) {
      this.text(sheet, { kind: "box", box: stamp.box, size: 6, min: 5 }, text, { path: `stamp:${label}`, label });
      return;
    }
    const x = stamp.align === "right" ? stamp.box.x1 - this.painter.width(text, size) : stamp.box.x0;
    this.painter.draw(sheet.page, text, x, stamp.box.y1 - 3, size, BLACK);
  }

  dateParts(sheet: Sheet, spot: DatePartsSpot, value: string, target: Target): void {
    const parts = dateParts(value);
    if (!parts) {
      this.text(sheet, { kind: "lines", lines: [...spot.parts] }, value, target);
      return;
    }
    parts.forEach((part, i) => {
      const { x0, x1, y } = spot.parts[i];
      let size = 9;
      while (size > 6 && this.painter.width(part, size) > x1 - x0) size -= 0.25;
      const x = x0 + Math.max(0, (x1 - x0 - this.painter.width(part, size)) / 2);
      this.painter.draw(sheet.page, part, x, y - RULE_GAP, size, INK);
    });
    this.printed.add(target.path);
  }

  mark(sheet: Sheet, mark: Mark): void {
    if ("tick" in mark) {
      tick(sheet.page, mark.tick);
      return;
    }
    ring(sheet.page, mark.ring);
    if (mark.tickAt) {
      const { x, y } = mark.tickAt;
      tick(sheet.page, { x0: x - 3.2, y0: y - 3.6, x1: x + 3.2, y1: y + 3.6 });
    }
  }

  /** Ticks or rings the chosen options; an option with no mark is listed. */
  choices(sheet: Sheet, spot: MarksSpot, value: unknown, target: Target): void {
    const chosen = (Array.isArray(value) ? value : [value]).filter((v) => !isEmpty(v));
    const unplaced: string[] = [];
    let anyMarked = false;
    for (const option of chosen) {
      if (typeof option === "string" && Object.prototype.hasOwnProperty.call(spot.options, option)) {
        this.mark(sheet, spot.options[option]);
        this.printed.add(`${target.path}=${option}`);
        this.printed.add(target.path);
        anyMarked = true;
      } else {
        unplaced.push(describe(option));
      }
    }
    if (anyMarked && spot.anyTick) tick(sheet.page, spot.anyTick);
    if (unplaced.length) this.aside(target, `${target.label}: recorded, with no box for it on the form`, unplaced.join(", "));
  }

  scalar(sheet: Sheet, spot: ScalarSpot, type: SubField["type"], value: unknown, target: Target): void {
    if (isEmpty(value)) return;
    if (spot.kind === "marks") {
      this.choices(sheet, spot, value, target);
      return;
    }
    if (typeof value !== "string" && typeof value !== "number") {
      this.aside(target, target.label, describe(value));
      return;
    }
    const text = type === "date" ? printDate(String(value)) : String(value);
    if (spot.kind === "dateParts") this.dateParts(sheet, spot, String(value), target);
    else this.text(sheet, spot, spot.kind === "box" ? `${spot.caption ?? ""}${text}` : text, target);
  }

  yesNo(sheet: Sheet, spot: YesNoSpot, value: unknown, partner: unknown, target: Target): void {
    if (!isRecord(value)) {
      if (!isEmpty(value)) this.aside(target, target.label, describe(value));
      return;
    }
    const answer = value.answer === "yes" || value.answer === "no" ? value.answer : null;
    if (!answer && !isEmpty(value.answer)) this.aside(target, `${target.label}: answer`, describe(value.answer));
    if (answer) {
      const other = isRecord(partner) ? partner.answer : "";
      const contradicted = spot.sharesBoxesWith !== undefined && !isEmpty(other) && other !== answer;
      const box = answer === "yes" ? spot.yes : spot.no;
      if (box && !contradicted) this.mark(sheet, box);
      if (spot.echo) {
        const word = answer === "yes" ? "— Yes" : "— No";
        this.painter.draw(sheet.page, word, spot.echo.x, spot.echo.y, 8.5, INK);
      }
      this.printed.add(`${target.path}=${answer}`);
      this.printed.add(target.path);
    }
    if (!isEmpty(value.detail)) {
      const detail = { path: `${target.path}.detail`, label: `${target.label} — details` };
      if (spot.detail) this.text(sheet, spot.detail, describe(value.detail), detail);
      else this.aside(detail, detail.label, describe(value.detail));
    }
    for (const [key, extra] of Object.entries(value)) {
      if (key !== "answer" && key !== "detail" && !isEmpty(extra)) this.aside(target, `${target.label}: ${key}`, describe(extra));
    }
  }

  scale(sheet: Sheet, spot: ScaleSpot, value: unknown, partner: unknown, target: Target): void {
    if (isEmpty(value)) return;
    const raw = String(value).trim();
    const n = Number(raw);
    if (!/^\d{1,2}$/.test(raw) || n > 10) {
      if (spot.value) this.text(sheet, spot.value, describe(value), target);
      else this.aside(target, target.label, describe(value));
      return;
    }
    const x = spot.centers[n];
    const { page } = sheet;
    const cy = page.getHeight() - spot.y;
    if (spot.variant === "post") {
      page.drawRectangle({ x: x - 8.5, y: cy - 8.5, width: 17, height: 17, borderColor: INK, borderWidth: 1.3 });
    } else {
      page.drawCircle({ x, y: cy, size: spot.variant === "pre" ? 6.8 : 8.5, borderColor: INK, borderWidth: 1.3 });
    }
    if (spot.variant !== "only") {
      // Both can land on one number; then one caption names both.
      const same = partner !== undefined && String(partner).trim() === raw;
      const caption = same ? (spot.variant === "post" ? "PRE + POST" : "") : spot.variant.toUpperCase();
      if (caption) this.painter.draw(page, caption, x - this.painter.width(caption, 5.5) / 2, spot.y - 10.5, 5.5, INK);
    }
    if (spot.value) {
      const caption = spot.value.kind === "box" ? (spot.value.caption ?? "") : "";
      this.text(sheet, spot.value, `${caption}${n} / 10`, target);
    }
    this.printed.add(target.path);
  }
}

function slotsOf(spot: TextSpot, size: number): Slot[] {
  if (spot.kind === "lines") {
    return spot.lines.map((l) => ({ x: l.x0 + 1.5, width: l.x1 - l.x0 - 3, baseline: l.y - RULE_GAP }));
  }
  const { x0, y0, x1, y1 } = spot.box;
  const leading = size * 1.18;
  const count = Math.max(1, Math.floor((y1 - y0 - size * 1.1) / leading) + 1);
  return Array.from({ length: count }, (_, i) => ({ x: x0, width: x1 - x0, baseline: y0 + size * 0.95 + i * leading }));
}

/** A check mark filling a printed box. */
function tick(page: PDFPage, box: Rect): void {
  const w = box.x1 - box.x0;
  const h = box.y1 - box.y0;
  const at = (fx: number, fy: number) => ({ x: box.x0 + w * fx, y: page.getHeight() - (box.y0 + h * fy) });
  const thickness = Math.max(1.1, w * 0.14);
  page.drawLine({ start: at(0.12, 0.52), end: at(0.42, 0.84), thickness, color: INK });
  page.drawLine({ start: at(0.4, 0.84), end: at(0.96, 0.08), thickness, color: INK });
}

/** A rounded outline round a printed word. */
function ring(page: PDFPage, box: Rect): void {
  const { y0, y1 } = box;
  // The therapy chart sets its lists in 7pt with 2pt between words: a thinner,
  // tighter outline there keeps neighbouring rings apart.
  const small = y1 - y0 < 9;
  const x0 = box.x0 - (small ? 0.7 : 1.2);
  const x1 = box.x1 + (small ? 0.7 : 1.2);
  const r = Math.min((y1 - y0) / 2, 5);
  const path = [
    `M ${x0 + r} ${y0}`,
    `L ${x1 - r} ${y0}`,
    `Q ${x1} ${y0} ${x1} ${y0 + r}`,
    `L ${x1} ${y1 - r}`,
    `Q ${x1} ${y1} ${x1 - r} ${y1}`,
    `L ${x0 + r} ${y1}`,
    `Q ${x0} ${y1} ${x0} ${y1 - r}`,
    `L ${x0} ${y0 + r}`,
    `Q ${x0} ${y0} ${x0 + r} ${y0}`,
    "Z",
  ].join(" ");
  // drawSvgPath measures y downwards from the point given, like our layouts.
  page.drawSvgPath(path, { x: 0, y: page.getHeight(), borderColor: INK, borderWidth: small ? 0.75 : 1 });
}

// ---------------------------------------------------------------------------
// The document
// ---------------------------------------------------------------------------

type RepeatDefinition = Extract<ClinicalField, { type: "repeat" }>;

interface RepeatPlan {
  field: RepeatDefinition;
  placement: Extract<Placement, { kind: "repeat" }>;
  items: Record<string, unknown>[];
  sheets: number;
}

const allFields = (def: ClinicalFormDefinition) => def.sections.flatMap((s) => [...s.fields]);

function planRepeats(def: ClinicalFormDefinition, layout: FormLayout, answers: ClinicalAnswers): RepeatPlan[] {
  return allFields(def).flatMap((field) => {
    const placement = layout.fields[field.key];
    if (field.type !== "repeat" || placement?.kind !== "repeat") return [];
    const value: unknown = answers[field.key];
    const items = Array.isArray(value) ? value.filter(isRecord) : [];
    return [{ field, placement, items, sheets: Math.max(1, Math.ceil(items.length / placement.slots.length)) }];
  });
}

/** Everything stored that the definition has no field for. */
function writeStrays(writer: FormWriter, def: ClinicalFormDefinition, answers: ClinicalAnswers): void {
  const known = new Map(allFields(def).map((f) => [f.key, f]));
  const stray = (path: string, label: string, value: unknown) =>
    writer.aside({ path, label }, `${label} (recorded, not part of the printed form)`, describe(value));
  for (const [key, value] of Object.entries(answers)) {
    const field = known.get(key);
    if (isEmpty(value)) continue;
    if (!field || field.type === "static") {
      stray(key, key, value);
    } else if (field.type === "repeat") {
      if (!Array.isArray(value)) {
        stray(key, field.label, value);
        continue;
      }
      const subs = new Set(field.fields.map((f) => f.key));
      value.forEach((item, i) => {
        if (!isRecord(item)) {
          if (!isEmpty(item)) stray(`${key}[${i}]`, `${field.label} ${i + 1}`, item);
          return;
        }
        for (const [sub, v] of Object.entries(item)) {
          if (!subs.has(sub) && !isEmpty(v)) stray(`${key}[${i}].${sub}`, `${field.label} ${i + 1}: ${sub}`, v);
        }
      });
    } else if (field.type === "table") {
      if (!isRecord(value)) {
        stray(key, field.label, value);
        continue;
      }
      for (const [row, cells] of Object.entries(value)) {
        const knownRow = field.rows.some((r) => r.key === row);
        if (!knownRow || !isRecord(cells)) {
          if (!isEmpty(cells)) stray(`${key}.${row}`, `${field.label}: ${row}`, cells);
          continue;
        }
        for (const [column, v] of Object.entries(cells)) {
          if (!field.columns.some((c) => c.key === column) && !isEmpty(v)) {
            stray(`${key}.${row}.${column}`, `${field.label}: ${row}, ${column}`, v);
          }
        }
      }
    }
  }
}

function writeRepeatSlots(writer: FormWriter, sheet: Sheet, plan: RepeatPlan, sheetNo: number): void {
  const { field, placement, items } = plan;
  const perSheet = placement.slots.length;
  placement.slots.forEach((slot, s) => {
    const index = sheetNo * perSheet + s;
    const item = items[index];
    if (!item) return;
    const date = typeof item.date === "string" && dateParts(item.date) ? `, ${printDate(item.date)}` : "";
    const name = `${field.itemName.charAt(0).toUpperCase()}${field.itemName.slice(1)} ${index + 1}${date}`;
    for (const sub of field.fields) {
      const spot = slot[sub.key];
      const target = { path: `${field.key}[${index}].${sub.key}`, label: `${name} — ${sub.label}` };
      if (spot) writer.scalar(sheet, spot, sub.type, item[sub.key], target);
      else if (!isEmpty(item[sub.key])) writer.aside(target, target.label, describe(item[sub.key]));
    }
  });
}

function writeField(writer: FormWriter, sheet: Sheet, field: ClinicalField, placement: Placement, answers: ClinicalAnswers): void {
  const value: unknown = answers[field.key];
  const target: Target = { path: field.key, label: field.label };
  switch (field.type) {
    case "static":
    case "repeat":
      return;
    case "yesno":
      if (placement.kind === "yesno") {
        const partner = placement.sharesBoxesWith ? answers[placement.sharesBoxesWith] : undefined;
        writer.yesNo(sheet, placement, value, partner, target);
      }
      return;
    case "scale":
      if (placement.kind === "scale") {
        writer.scale(sheet, placement, value, placement.partner ? answers[placement.partner] : undefined, target);
      }
      return;
    case "table": {
      if (placement.kind !== "table" || !isRecord(value)) return;
      for (const row of field.rows) {
        const cells = value[row.key];
        if (!isRecord(cells)) continue;
        for (const column of field.columns) {
          const spot = placement.cells[row.key]?.[column.key];
          const cellTarget = {
            path: `${field.key}.${row.key}.${column.key}`,
            label: `${field.label}: ${row.label}, ${column.label}`,
          };
          if (spot) writer.scalar(sheet, spot, "text", cells[column.key], cellTarget);
          else if (!isEmpty(cells[column.key])) writer.aside(cellTarget, cellTarget.label, describe(cells[column.key]));
        }
      }
      return;
    }
    default:
      if (placement.kind !== "yesno" && placement.kind !== "scale" && placement.kind !== "table" && placement.kind !== "repeat") {
        writer.scalar(sheet, placement, field.type, value, target);
      }
  }
}

/** Added copies of one page of a longer form hide everything but the list. */
function coverOtherSections(
  painter: TextPainter,
  page: PDFPage,
  cover: NonNullable<FormLayout["extraSheetCover"]>,
  guest: string,
): void {
  const { x0, y0, x1, y1 } = cover.box;
  page.drawRectangle({ x: x0, y: page.getHeight() - y1, width: x1 - x0, height: y1 - y0, color: WHITE });
  [`Guest: ${guest}`, ...cover.note].forEach((line, i) => painter.draw(page, line, 36, 160 + i * 16, 10, BLACK));
}

// ---------------------------------------------------------------------------
// Continuation pages
// ---------------------------------------------------------------------------

function writeContinuationPages(
  doc: PDFDocument,
  painter: TextPainter,
  title: string,
  guest: string,
  uhid: string,
  entries: readonly ContinuationEntry[],
): void {
  const [width, height] = PageSizes.A4;
  const left = 36;
  const right = width - 36;
  const bottom = height - 48;
  let page!: PDFPage;
  let y = 0;

  /** Wrap to the page width, however long, breaking words only if one alone
   *  is wider than the page. */
  const wrap = (text: string, size: number): string[] => {
    const out: string[] = [];
    for (const paragraph of text.split("\n")) {
      const slots = (s: number) => Array.from({ length: paragraph.length + 1 }, () => ({ x: 0, width: right - left, baseline: 0 }));
      const fitted = fitText(paragraph, slots, size, size, (t, s) => painter.width(t, s));
      out.push(...fitted.lines.map((l) => l.text));
    }
    return out;
  };

  const newPage = () => {
    page = doc.addPage(PageSizes.A4);
    y = 46;
    painter.draw(page, `Continuation — ${title}`, left, y, 14, BLACK);
    y += 18;
    for (const line of wrap(`Guest: ${guest}  |  Client ID / Admission No: ${uhid}`.replace(/ {2,}/g, " "), 10)) {
      painter.draw(page, line, left, y, 10, BLACK);
      y += 14;
    }
    page.drawLine({ start: { x: left, y: height - y + 4 }, end: { x: right, y: height - y + 4 }, thickness: 0.8, color: GREY });
    y += 18;
  };

  newPage();
  for (const entry of entries) {
    const heading = wrap(entry.heading, 9);
    const body = wrap(entry.body, 10);
    // A heading is never left alone at the foot of a page.
    if (y + heading.length * 12.5 + Math.min(body.length, 2) * 14 > bottom) newPage();
    for (const line of heading) {
      painter.draw(page, line, left, y, 9, GREY);
      y += 12.5;
    }
    y += 1.5;
    for (const line of body) {
      if (y > bottom) {
        newPage();
        painter.draw(page, `${heading[0]} …`, left, y, 9, GREY);
        y += 15;
      }
      painter.draw(page, line, left, y, 10, INK);
      y += 14;
    }
    y += 9;
  }
}

// ---------------------------------------------------------------------------
// Entry points
// ---------------------------------------------------------------------------

async function build(
  def: ClinicalFormDefinition,
  answers: ClinicalAnswers,
  ctx: ClinicalPrintContext,
): Promise<ClinicalPdfResult> {
  const layout = FORM_LAYOUTS[def.type];
  const doc = await PDFDocument.create();
  doc.setTitle(def.title);
  doc.setProducer("Trē Wellness CRM");

  // Every string that could be printed decides which scripts get embedded.
  const strings: string[] = [ctx.guestName, ctx.uhid ?? ""];
  everyString(answers, strings);
  const writer = new FormWriter(await TextPainter.create(doc, strings));

  const templates = new Map<string, PDFDocument>();
  for (const { file } of layout.pages) {
    if (!templates.has(file)) templates.set(file, await PDFDocument.load(readAsset("templates", file)));
  }

  const repeats = planRepeats(def, layout, answers);
  const planned: { template: number; sheetNo: number; sheetsOfPage: number }[] = [];
  layout.pages.forEach((_, template) => {
    const sheets = Math.max(1, ...repeats.filter((r) => r.placement.page === template).map((r) => r.sheets));
    for (let sheetNo = 0; sheetNo < sheets; sheetNo++) planned.push({ template, sheetNo, sheetsOfPage: sheets });
  });

  const sheets: Sheet[] = [];
  for (const { template } of planned) {
    const source = layout.pages[template];
    const [copy] = await doc.copyPages(templates.get(source.file)!, [source.index]);
    sheets.push({ page: doc.addPage(copy), number: sheets.length + 1 });
  }

  planned.forEach(({ template, sheetNo, sheetsOfPage }, i) => {
    const sheet = sheets[i];
    // On a form that IS the list, every sheet carries the whole header. On one
    // page of a longer form, an added copy carries the added rows only.
    const addedRowsOnly = sheetNo > 0 && layout.extraSheetCover !== undefined;
    if (addedRowsOnly) {
      const guest = writer.clean(ctx.guestName, "Guest name").replace(/\n/g, " ");
      coverOtherSections(writer.painter, sheet.page, layout.extraSheetCover!, guest);
    }

    for (const stamp of layout.uhid) {
      if (stamp.page === template && ctx.uhid) writer.stamp(sheet, stamp, ctx.uhid, "Client ID");
    }
    for (const stamp of layout.guestName ?? []) {
      if (stamp.page === template && ctx.guestName) writer.stamp(sheet, stamp, ctx.guestName, "Guest name");
    }
    if (!addedRowsOnly) {
      for (const field of allFields(def)) {
        const placement = layout.fields[field.key];
        if (placement && placement.page === template) writeField(writer, sheet, field, placement, answers);
      }
    }
    for (const plan of repeats) {
      if (plan.placement.page === template) writeRepeatSlots(writer, sheet, plan, sheetNo);
    }
    if (sheetsOfPage > 1) {
      // On a longer form the count is of that page's copies, so say so.
      const label = `${layout.pages.length > 1 ? `Page ${template + 1}, sheet` : "Sheet"} ${sheetNo + 1} of ${sheetsOfPage}`;
      writer.painter.draw(sheet.page, label, 553 - writer.painter.width(label, 8), 833, 8, WHITE);
    }
  });

  // A field the layout does not know yet (added to the definition after this
  // file) is still printed, on the continuation page.
  for (const field of allFields(def)) {
    if (field.type !== "static" && !layout.fields[field.key] && !isEmpty(answers[field.key])) {
      writer.aside({ path: field.key, label: field.label }, field.label, describe(answers[field.key]));
    }
  }
  writeStrays(writer, def, answers);

  const guest = writer.clean(ctx.guestName, "Guest name");
  writer.noteUnprintable();
  if (writer.continuation.length) {
    writeContinuationPages(doc, writer.painter, def.title, guest, ctx.uhid ?? "", writer.continuation);
  }

  return {
    bytes: await doc.save(),
    continuation: writer.continuation,
    printed: writer.printed,
    pageCount: doc.getPageCount(),
  };
}

/** The PDF plus an account of what went where. */
export async function buildClinicalFormPdf(
  type: ClinicalFormType,
  answers: ClinicalAnswers,
  ctx: ClinicalPrintContext,
): Promise<ClinicalPdfResult> {
  const def = clinicalFormDefinition(type);
  if (!def) throw new Error(`Unknown clinical form type: ${type}`);
  if (!isRecord(answers)) throw new Error("Clinical form answers must be an object keyed by field.");
  return build(def, answers, ctx);
}

export async function renderClinicalFormPdf(
  type: ClinicalFormType,
  answers: ClinicalAnswers,
  ctx: ClinicalPrintContext,
): Promise<Uint8Array> {
  return (await buildClinicalFormPdf(type, answers, ctx)).bytes;
}
