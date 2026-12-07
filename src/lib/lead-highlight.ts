import type { TaskKind } from "@prisma/client";
import { formatIST } from "./utils";
import type { EnquiryDTO } from "./types";

/**
 * Outlining a lead that is waiting on its owner.
 *
 * An Admin, Manager or Doctor's remark raises a task in the OWNER's queue
 * (see raiseRemarkTaskForOwner), and ordinary follow-ups, payment chases and
 * doctor reviews are tasks too — but the lead itself looked like every other
 * lead on the board, so the work was only found by whoever went looking in
 * Tasks. A boundary round the lead says "something is waiting here" from
 * across the board, in both the places a lead is listed: the kanban card and
 * the table row.
 *
 * Three tones, strongest first, because an unread note, a late task and a
 * task that is merely pending are different jobs:
 *
 *  - rose once a task time on the lead has come up — the remark task's own
 *    6-hour clock (REMARK_TASK_DUE_HOURS) or any task set on it by hand.
 *    Something on this lead is due now, which is the moment the owner is
 *    meant to stop scrolling past it,
 *  - amber while a colleague's remark is simply waiting to be read,
 *  - blue for any other pending task that is not due yet — present, but
 *    quieter than the two that need the owner today.
 *
 * Every open task outlines the lead (a lead with none is left plain), so the
 * colour is never the only telling: the open-tasks chip carries the count and
 * the hover text names what is waiting.
 *
 * The due check is re-evaluated on each render, so a lead crosses from amber
 * or blue to rose on the board's next auto-refresh rather than at the stroke
 * of the minute. Close enough for a 6-hour clock.
 */

/** The kind raiseRemarkTaskForOwner opens; `satisfies` so a rename is caught. */
const REMARK_FOLLOWUP = "remark_followup" satisfies TaskKind;

export type LeadHighlightTone = "task" | "remark" | "due";

export interface LeadHighlight {
  tone: LeadHighlightTone;
  /** Hover text naming what is waiting, and what is late about it. */
  title: string;
  /** Border for the board card, which has a border of its own to colour. */
  cardClassName: string;
  /** Wash for a table row. A row cannot carry the whole boundary: its
   *  `last:border-0` would win over any border-width this adds. */
  rowClassName: string;
  /** Left bar, applied to the row's FIRST CELL for the reason above. */
  rowBarClassName: string;
}

const TONES: Record<LeadHighlightTone, Omit<LeadHighlight, "tone" | "title">> = {
  task: {
    cardClassName: "border-sky-400 ring-2 ring-sky-200",
    rowClassName: "bg-sky-50",
    rowBarClassName: "border-l-4 border-l-sky-400",
  },
  remark: {
    cardClassName: "border-amber-400 ring-2 ring-amber-300",
    rowClassName: "bg-amber-50",
    rowBarClassName: "border-l-4 border-l-amber-400",
  },
  due: {
    cardClassName: "border-rose-500 ring-2 ring-rose-300",
    rowClassName: "bg-rose-50",
    rowBarClassName: "border-l-4 border-l-rose-500",
  },
};

const DUE_FORMAT = { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" } as const;

export function leadHighlight(
  enquiry: Pick<EnquiryDTO, "openTasks">,
  now: number = Date.now(),
): LeadHighlight | null {
  const { count, remarkFollowup, items } = enquiry.openTasks;
  if (count === 0 && !remarkFollowup) return null;

  // items is soonest-due first with undated tasks last (getOpenTasksBatch),
  // so the head is the soonest due time on the whole lead.
  const next = items[0];
  const soonest = next?.dueAt ?? null;
  const due = soonest !== null && new Date(soonest).getTime() <= now;

  // The remark task's own title names the colleague ("Read the new comment
  // from Dr Rao"). It can be absent on a lead carrying more open tasks than
  // the preview holds, hence the fallback.
  const remark = remarkFollowup
    ? (items.find((t) => t.kind === REMARK_FOLLOWUP)?.title ?? "A new remark or comment is waiting on this lead")
    : null;
  const pending = `${count} pending task${count === 1 ? "" : "s"}${next ? ` — next: ${next.title}` : ""}`;

  if (due) {
    const when = formatIST(soonest, DUE_FORMAT);
    return {
      tone: "due",
      title: remark
        ? `${remark} — and a task on this lead came due ${when}`
        : `${next.title} — came due ${when}${count > 1 ? ` (${count} pending tasks)` : ""}`,
      ...TONES.due,
    };
  }
  if (remark) return { tone: "remark", title: `${remark} — not read yet`, ...TONES.remark };
  return { tone: "task", title: pending, ...TONES.task };
}
