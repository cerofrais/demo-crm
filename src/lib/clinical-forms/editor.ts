/** What the form editor needs to know that is not about drawing. Client-safe. */
import { stableStringify } from "./answers";
import type {
  ClinicalAnswer,
  ClinicalAnswers,
  RepeatField,
  RepeatItem,
  TableAnswer,
  YesNoAnswer,
} from "./definitions";

const isBlank = (v: string | string[] | undefined) => !v || v.length === 0;

function compact<T>(object: Record<string, T>, keep: (v: T) => boolean): Record<string, T> {
  return Object.fromEntries(Object.entries(object).filter(([, v]) => keep(v)));
}

const compactItem = (item: RepeatItem): RepeatItem => compact(item, (v) => !isBlank(v));

function pruneAnswer(answer: ClinicalAnswer): ClinicalAnswer | null {
  if (typeof answer === "string") return answer === "" ? null : answer;
  if (Array.isArray(answer)) {
    if (answer.length === 0) return null;
    if (typeof answer[0] === "string") return answer;
    // An entry with nothing in it was added and never used.
    const items = (answer as RepeatItem[]).map(compactItem).filter((i) => Object.keys(i).length > 0);
    return items.length ? items : null;
  }
  if (typeof (answer as YesNoAnswer).answer === "string") {
    const yesNo = answer as YesNoAnswer;
    return yesNo.answer || yesNo.detail ? yesNo : null;
  }
  const rows = compact(
    Object.fromEntries(
      Object.entries(answer as TableAnswer).map(([key, row]) => [key, compact(row, (v) => v !== "")]),
    ),
    (row) => Object.keys(row).length > 0,
  );
  return Object.keys(rows).length ? rows : null;
}

/** Drop everything unanswered, so a box typed into and cleared is not a change
 *  and only real answers are stored. */
export function pruneAnswers(answers: ClinicalAnswers): ClinicalAnswers {
  return Object.fromEntries(
    Object.entries(answers).flatMap(([key, value]) => {
      const kept = pruneAnswer(value);
      return kept === null ? [] : [[key, kept]];
    }),
  );
}

export const answersFingerprint = (answers: ClinicalAnswers) => stableStringify(pruneAnswers(answers));

/** The sub-field that says which day an entry is for, if the list has one. */
export const entryDateKey = (field: RepeatField) =>
  field.fields.find((f) => f.type === "date" && f.prefill === "today")?.key ?? null;

/** Lists whose entries are mostly ticks — a therapy chart — where today often
 *  repeats yesterday. */
export const canCopyPrevious = (field: RepeatField) => field.fields.some((f) => f.type === "multi");

/**
 * A new entry, dated today. With `copyFrom`, today starts from the previous
 * entry's ticks — only the ticks: notes, readings and times are observations of
 * a particular day and are never carried forward.
 */
export function newEntry(field: RepeatField, today: string, copyFrom?: RepeatItem): RepeatItem {
  const entry: RepeatItem = {};
  if (copyFrom) {
    for (const sub of field.fields) {
      const value = copyFrom[sub.key];
      if (sub.type === "multi" && Array.isArray(value) && value.length) entry[sub.key] = [...value];
    }
  }
  const dateKey = entryDateKey(field);
  if (dateKey) entry[dateKey] = today;
  return entry;
}

/** Whether removing an entry would lose anything beyond its date. */
export function entryHasContent(field: RepeatField, entry: RepeatItem): boolean {
  const dateKey = entryDateKey(field);
  return Object.entries(compactItem(entry)).some(([key]) => key !== dateKey);
}

/** "2026-03-04" -> "4 Mar 2026". A calendar date, so no time zone applies. */
export function formatFormDate(value: string): string {
  const d = new Date(`${value}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return value;
  return d.toLocaleDateString("en-IN", { timeZone: "UTC", day: "numeric", month: "short", year: "numeric" });
}

/** The line a collapsed entry shows: when it was, and a taste of what is in it. */
export function entrySummary(field: RepeatField, entry: RepeatItem): { when: string; what: string } {
  const dateKey = entryDateKey(field);
  const date = dateKey ? entry[dateKey] : undefined;
  const time = field.fields.find((f) => f.type === "time");
  const when = [
    typeof date === "string" && date ? formatFormDate(date) : "",
    time && typeof entry[time.key] === "string" ? (entry[time.key] as string) : "",
  ]
    .filter(Boolean)
    .join(", ");
  const parts: string[] = [];
  let ticks = 0;
  for (const sub of field.fields) {
    const value = entry[sub.key];
    if (sub.key === dateKey || sub.type === "time" || isBlank(value)) continue;
    if (Array.isArray(value)) ticks += value.length;
    else parts.push(sub.type === "textarea" ? value! : `${sub.label}: ${value}`);
  }
  if (ticks) parts.unshift(`${ticks} ticked`);
  return { when, what: parts.slice(0, 3).join(" · ") };
}

// ── Attachments ───────────────────────────────────────────────────────────

/** What the "medical" document category accepts (lib/storage.ts). */
const ATTACHMENT_TYPES: Record<string, string> = {
  pdf: "application/pdf",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
};
export const ATTACHMENT_ACCEPT = [...new Set(Object.values(ATTACHMENT_TYPES))].join(",");
export const ATTACHMENT_MAX_BYTES = 25 * 1024 * 1024;

export function attachmentMimeType(file: { name: string; type: string }): string | null {
  if (Object.values(ATTACHMENT_TYPES).includes(file.type)) return file.type;
  // Some systems send no type at all; the extension is all there is.
  return file.type ? null : (ATTACHMENT_TYPES[file.name.split(".").pop()?.toLowerCase() ?? ""] ?? null);
}

/** Why a picked file cannot be attached, or null when it can. */
export function attachmentProblem(file: { name: string; type: string; size: number }): string | null {
  if (!attachmentMimeType(file)) return `${file.name}: only PDF, JPG, PNG or WebP files can be attached.`;
  if (file.size === 0) return `${file.name} is empty.`;
  if (file.size > ATTACHMENT_MAX_BYTES) return `${file.name} is larger than 25 MB.`;
  return null;
}

/**
 * A guest's documents refuse two files of one name, and scanners call
 * everything "scan.pdf" — so the name says which form it belongs to. `attempt`
 * numbers a second file of the same name on the same form.
 */
export function attachmentFilename(
  form: { id: string; title: string; formDate: string },
  original: string,
  attempt = 1,
): string {
  const dot = original.lastIndexOf(".");
  const stem = (dot > 0 ? original.slice(0, dot) : original).slice(0, 60);
  const extension = dot > 0 ? original.slice(dot) : "";
  const suffix = attempt > 1 ? ` (${attempt})` : "";
  return `${form.title} ${form.formDate} ${form.id.slice(0, 8)} - ${stem}${suffix}${extension}`;
}
