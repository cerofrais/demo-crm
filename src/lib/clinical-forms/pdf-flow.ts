/**
 * Fitting an answer into the room the paper gives it: wrap it over the ruled
 * lines, shrink it moderately, and if it still does not fit, say so on the line
 * and hand the rest back to be printed on a continuation page. Whatever goes
 * in comes out in `lines` or in `overflow` — nothing is clipped.
 */
import { graphemes } from "./pdf-text";

/** One writable line: left edge, width, and baseline from the top of the page. */
export interface Slot {
  x: number;
  width: number;
  baseline: number;
}

export type Measure = (text: string, size: number) => number;

export interface PlacedLine {
  text: string;
  x: number;
  baseline: number;
  size: number;
}

export interface Fitted {
  size: number;
  lines: PlacedLine[];
  /** Printed after the last words when the answer runs on elsewhere. */
  mark?: PlacedLine;
  /** The part still to be printed. */
  overflow?: string;
}

/** More letters than any line holds: all that is ever looked at to split an
 *  unbroken run, so a pasted 100,000-character token stays quick. */
const LONGEST_LINE = 600;

/** Fill `slots` in order. Returns the lines and whatever did not go in. */
function flow(text: string, slots: readonly Slot[], size: number, measure: Measure): { lines: string[]; rest: string } {
  const paragraphs = text.split("\n").map((p) => p.split(" ").filter(Boolean));
  const lines: string[] = [];
  let p = 0;
  for (let i = 0; i < slots.length && p < paragraphs.length; i++) {
    const words = paragraphs[p];
    const width = slots[i].width;
    let line = "";
    while (words.length) {
      const candidate = line ? `${line} ${words[0]}` : words[0];
      if (candidate.length <= LONGEST_LINE && measure(candidate, size) <= width) {
        line = candidate;
        words.shift();
        continue;
      }
      if (line) break;
      // The word does not fit an empty line. Leave the line (the short one
      // after a printed caption) if a later one takes the word whole…
      const alone = words[0].length > LONGEST_LINE ? Infinity : measure(words[0], size);
      if (slots.slice(i + 1).some((s) => s.width >= alone)) break;
      // …otherwise it has to be split between letters.
      const letters = graphemes(words[0].slice(0, LONGEST_LINE));
      // The most leading letters that fit, found by halving.
      let take = 0;
      let tooMany = letters.length + 1;
      while (tooMany - take > 1) {
        const middle = (take + tooMany) >> 1;
        if (measure(letters.slice(0, middle).join(""), size) <= width) take = middle;
        else tooMany = middle;
      }
      if (take) {
        line = letters.slice(0, take).join("");
        words[0] = words[0].slice(line.length);
        if (!words[0]) words.shift();
      }
      break;
    }
    lines[i] = line;
    if (!words.length) p++;
  }
  const rest = paragraphs
    .slice(p)
    .map((words) => words.join(" "))
    .join("\n")
    .trim();
  return { lines: Array.from(lines, (l) => l ?? ""), rest };
}

const place = (lines: string[], slots: readonly Slot[], size: number): PlacedLine[] =>
  lines.map((text, i) => ({ text, x: slots[i].x, baseline: slots[i].baseline, size })).filter((l) => l.text);

/** Blank lines would waste ruled lines the answer needs. */
const tidy = (text: string) =>
  text
    .split("\n")
    .map((l) => l.replace(/ {2,}/g, " ").trim())
    .filter(Boolean)
    .join("\n");

/** The writer's line breaks, run together for when they will not all fit. */
const joined = (text: string) => text.split("\n").reduce((all, next) => (all ? `${all}${/[.;,:]$/.test(all) ? " " : "; "}${next}` : next), "");

/** Narrower than this in total, a few words of an answer would only mislead:
 *  the whole of it goes to the continuation page. */
const TOO_SMALL_TO_SPLIT = 90;

export const CONTINUED = "(continued)";
const CONTINUED_SHORT = "(cont.)";

export function fitText(
  raw: string,
  slotsFor: (size: number) => Slot[],
  size: number,
  minSize: number,
  measure: Measure,
): Fitted {
  const text = tidy(raw);
  if (!text) return { size, lines: [] };

  const sizes: number[] = [];
  for (let s = size; s > minSize; s -= 0.5) sizes.push(s);
  sizes.push(minSize);

  const variants = text.includes("\n") ? [text, joined(text)] : [text];
  for (const variant of variants) {
    for (const s of sizes) {
      const slots = slotsFor(s);
      const { lines, rest } = flow(variant, slots, s, measure);
      if (!rest) return { size: s, lines: place(lines, slots, s) };
    }
  }

  // It does not fit. Keep room for the mark at the end of the last line.
  const slots = slotsFor(minSize);
  const last = slots[slots.length - 1];
  const wording = measure(CONTINUED, minSize) <= last.width * 0.7 ? CONTINUED : CONTINUED_SHORT;
  let markSize = minSize;
  while (markSize > 3.5 && measure(wording, markSize) > last.width) markSize -= 0.25;
  const markWidth = measure(wording, markSize) + 3;

  const total = slots.reduce((n, s) => n + s.width, 0);
  const shareLastLine = last.width - markWidth >= 14;
  const room = shareLastLine
    ? [...slots.slice(0, -1), { ...last, width: last.width - markWidth }]
    : slots.slice(0, -1);

  if (total < TOO_SMALL_TO_SPLIT || !room.length) {
    return {
      size: minSize,
      lines: [],
      mark: { text: wording, x: slots[0].x, baseline: slots[0].baseline, size: markSize },
      overflow: text,
    };
  }

  const { lines, rest } = flow(text, room, minSize, measure);
  const placed = place(lines, room, minSize);
  if (!rest) return { size: minSize, lines: placed };
  const tail = placed[placed.length - 1];
  const onLast = tail && tail.baseline === last.baseline;
  return {
    size: minSize,
    lines: placed,
    mark: { text: wording, x: onLast ? tail.x + measure(tail.text, minSize) + 3 : last.x, baseline: last.baseline, size: markSize },
    overflow: placed.length ? `… ${rest}` : text,
  };
}
