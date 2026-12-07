/** Axis arithmetic and label fitting, kept apart from the drawing so it can
 *  be tested. */

/** 0 up to a round number, in four or five equal steps. Counts get whole-number
 *  steps; percentages stop at 100. */
export function axisTicks(max: number, percent: boolean): number[] {
  const top = Math.max(max, percent ? 10 : 4);
  const rough = top / 4;
  const pow = 10 ** Math.floor(Math.log10(rough));
  let step = ([1, 2, 2.5, 5, 10].find((f) => f * pow >= rough) ?? 10) * pow;
  if (!percent) step = Math.max(1, Math.ceil(step));
  const ticks = [0];
  while (ticks[ticks.length - 1] < top) ticks.push(ticks[ticks.length - 1] + step);
  return percent ? ticks.filter((t) => t <= 100) : ticks;
}

/** Roughly how wide a character of the 11px axis type is. */
export const CHAR_PX = 6.4;

/**
 * A category name over at most two lines of `width` pixels, broken at spaces.
 * Null when it will not fit — the caller then lays the chart on its side
 * rather than overlap or cut names.
 */
export function wrapLabel(label: string, width: number): string[] | null {
  const perLine = Math.floor(width / CHAR_PX);
  if (label.length <= perLine) return [label];
  const lines: string[] = [""];
  for (const word of label.split(" ")) {
    const line = lines[lines.length - 1];
    const joined = line ? `${line} ${word}` : word;
    if (joined.length <= perLine) lines[lines.length - 1] = joined;
    else if (word.length <= perLine && line) lines.push(word);
    else return null;
  }
  return lines.length <= 2 ? lines : null;
}

/** Show every nth label so neighbours don't run into each other. */
export function labelStride(count: number, slotWidth: number, longest: number): number {
  const needed = longest * CHAR_PX + 8;
  return Math.max(1, Math.ceil(needed / Math.max(1, slotWidth)), count > 60 ? Math.ceil(count / 12) : 1);
}
