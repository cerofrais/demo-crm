/**
 * Where each answer of a clinical form goes on the blank printed original.
 *
 * All coordinates are PDF points on an A4 page measured from the TOP left,
 * which is how `pdftotext -bbox` and `pdftocairo -svg` report the templates.
 * If a template is replaced, these are re-measured from it with those tools.
 */

export interface Rect {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** A printed ruled line to write on: from x0 to x1, at height y. */
export interface Rule {
  x0: number;
  x1: number;
  y: number;
}

/** A place for running text. */
export type TextSpot =
  /** Flows along ruled lines, one after another. */
  | { kind: "lines"; lines: Rule[]; size?: number; min?: number }
  /** Wraps inside a rectangle, such as a table cell. */
  | {
      kind: "box";
      box: Rect;
      size?: number;
      min?: number;
      align?: "left" | "center";
      valign?: "top" | "middle";
      /** Printed before the answer where the paper has no label for it. */
      caption?: string;
    };

/** How a chosen option is shown: a tick inside a printed box, or a ring round
 *  a printed word (with an extra tick beside it where there is room). */
export type Mark = { tick: Rect } | { ring: Rect; tickAt?: { x: number; y: number } };

export interface MarksSpot {
  kind: "marks";
  /** Keyed by the option string exactly as definitions.ts spells it. */
  options: Record<string, Mark>;
  /** A printed box to tick as soon as anything in the list is chosen. */
  anyTick?: Rect;
}

export interface YesNoSpot {
  kind: "yesno";
  /** Absent when the paper prints no box of its own for this question. */
  yes?: Mark;
  no?: Mark;
  /** The follow-up line. Without one, any detail goes to the continuation page. */
  detail?: TextSpot;
  /** Write the answer in words beside the question, where two questions on the
   *  paper share one pair of boxes. */
  echo?: { x: number; y: number };
  /** The other question sharing the boxes; they are ticked only if the two
   *  answers do not contradict each other. */
  sharesBoxesWith?: string;
}

export interface ScaleSpot {
  kind: "scale";
  /** x of the printed numbers 0..10. */
  centers: readonly number[];
  /** Vertical middle of the printed numbers. */
  y: number;
  /** Two answers can share one printed scale; they are told apart by shape. */
  variant: "only" | "pre" | "post";
  partner?: string;
  /** A ruled line that also takes the number. */
  value?: TextSpot;
}

export interface DatePartsSpot {
  kind: "dateParts";
  /** The printed day / month / year dashes. */
  parts: readonly [Rule, Rule, Rule];
}

export type ScalarSpot = TextSpot | DatePartsSpot | MarksSpot;

export interface TableSpot {
  kind: "table";
  /** cells[rowKey][columnKey] */
  cells: Record<string, Record<string, TextSpot | MarksSpot>>;
}

export interface RepeatSpot {
  kind: "repeat";
  /** One entry per printed slot on a sheet, each keyed by sub-field key. */
  slots: Record<string, ScalarSpot>[];
}

export type FieldSpot = ScalarSpot | YesNoSpot | ScaleSpot | TableSpot | RepeatSpot;

/** A field's place, and which template page (0-based) it is on. */
export type Placement = FieldSpot & { page: number };

export interface Stamp {
  /** Template page, 0-based. */
  page: number;
  box: Rect;
  /** Printed before the value where the paper has no caption for it. */
  caption?: string;
  align?: "left" | "right";
}

export interface FormLayout {
  /** The blank pages, in print order. */
  pages: { file: string; index: number }[];
  /** The guest's UHID. */
  uhid: Stamp[];
  /** The guest's name, on pages that would otherwise not say whose they are. */
  guestName?: Stamp[];
  fields: Record<string, Placement>;
  /**
   * For a list printed on one page of a longer form: what an added copy of that
   * page hides, so its other, empty sections cannot be read as unanswered.
   */
  extraSheetCover?: { box: Rect; note: string[] };
}

// ---------------------------------------------------------------------------
// Builders, so the per-form files read as tables of coordinates
// ---------------------------------------------------------------------------

export const rect = (x0: number, y0: number, x1: number, y1: number): Rect => ({ x0, y0, x1, y1 });

export const rule = (x0: number, x1: number, y: number): Rule => ({ x0, x1, y });

/** Full-width ruled lines at each of `ys`. */
export const rules = (x0: number, x1: number, ys: readonly number[]): Rule[] => ys.map((y) => rule(x0, x1, y));

export const onLines = (lines: Rule[], opts: { size?: number; min?: number } = {}): TextSpot => ({ kind: "lines", lines, ...opts });

export const inBox = (
  box: Rect,
  opts: { size?: number; min?: number; align?: "left" | "center"; valign?: "top" | "middle"; caption?: string } = {},
): TextSpot => ({ kind: "box", box, ...opts });

export const on = (page: number, spot: FieldSpot): Placement => ({ ...spot, page });

export const marks = (options: Record<string, Mark>, anyTick?: Rect): MarksSpot => ({ kind: "marks", options, ...(anyTick ? { anyTick } : {}) });

/** Ring a word, given the box pdftotext reports for it. */
export const word = (x0: number, x1: number, top: number, bottom: number): Mark => ({ ring: rect(x0, top, x1, bottom) });

/** Ring several words that sit on one printed line. */
export const wordsOnLine = (top: number, bottom: number, spans: Record<string, readonly [number, number]>): Record<string, Mark> =>
  Object.fromEntries(Object.entries(spans).map(([option, [x0, x1]]) => [option, word(x0, x1, top, bottom)]));

/** A printed checkbox given its top-left corner and side. */
export const checkbox = (x: number, y: number, side: number): Mark => ({ tick: rect(x, y, x + side, y + side) });
