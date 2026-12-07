/**
 * What a form's answers are allowed to look like — generated from its
 * definition, never written per form, so a field added to definitions.ts is
 * accepted here without anyone remembering to say so twice.
 *
 * Three rules:
 *   - Nothing the definition does not ask. An unknown key is refused rather
 *     than stripped: silently dropping part of a medical record is worse than
 *     failing the save.
 *   - Everything is optional. A draft is saved half-filled all day long, so a
 *     missing key (or "") means unanswered and is always valid.
 *   - Everything is bounded: the blob is encrypted into one row and printed
 *     onto paper.
 *
 * Dependency-free apart from zod, so the editor can share the limits.
 */
import { z } from "zod";
import {
  answerFields,
  type ClinicalAnswers,
  type ClinicalField,
  type ClinicalFormDefinition,
  type SubField,
  type TableField,
} from "./definitions";

export const ANSWER_LIMITS = {
  /** A single-line answer, and one cell of a table. */
  text: 500,
  /** A box on the form. Generous: pre-arrival health issues are copied in. */
  textarea: 10_000,
  number: 32,
  /** The "if yes, give details" line. */
  detail: 2_000,
  /** Days on a therapy chart, sessions on a progression sheet. */
  repeatItems: 200,
  /** The whole form, serialised. */
  totalBytes: 500_000,
} as const;

export function isDateString(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const d = new Date(`${value}T00:00:00Z`);
  // The round trip is what refuses 30 February, which Date quietly rolls over.
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

const isTimeString = (value: string) => /^([01]\d|2[0-3]):[0-5]\d$/.test(value);

const bounded = (max: number) => z.string().max(max, `Keep this under ${max} characters`);

/** "" or one of the options. Not z.enum, whose error quotes the value back. */
const oneOf = (options: readonly string[]) =>
  z.string().refine((v) => v === "" || options.includes(v), "Not one of the options");

function subFieldSchema(field: SubField): z.ZodTypeAny {
  switch (field.type) {
    case "text":
      return bounded(ANSWER_LIMITS.text);
    case "textarea":
      return bounded(ANSWER_LIMITS.textarea);
    case "number":
      return bounded(ANSWER_LIMITS.number).refine(
        (v) => v === "" || /^-?\d+(\.\d+)?$/.test(v),
        "Enter a number",
      );
    case "date":
      return z.string().refine((v) => v === "" || isDateString(v), "Enter a valid date");
    case "time":
      return z.string().refine((v) => v === "" || isTimeString(v), "Enter a time as HH:mm");
    case "choice":
      return oneOf(field.options);
    case "multi":
      return z
        .array(z.string().refine((v) => field.options.includes(v), "Not one of the options"))
        .max(field.options.length, "Too many selections")
        .refine((v) => new Set(v).size === v.length, "The same option is ticked twice");
  }
}

/** An object of optional entries that refuses any key not listed. */
function partialStrict(entries: readonly (readonly [string, z.ZodTypeAny])[]) {
  return z.object(Object.fromEntries(entries.map(([key, schema]) => [key, schema.optional()]))).strict();
}

function tableSchema(field: TableField) {
  const row = partialStrict(
    field.columns.map(
      (c) => [c.key, c.options ? oneOf(c.options) : bounded(ANSWER_LIMITS.text)] as const,
    ),
  );
  return partialStrict(field.rows.map((r) => [r.key, row] as const));
}

function fieldSchema(field: Exclude<ClinicalField, { type: "static" }>): z.ZodTypeAny {
  switch (field.type) {
    case "yesno":
      return z
        .object({
          answer: z.enum(["yes", "no", ""]),
          detail: bounded(ANSWER_LIMITS.detail),
        })
        .strict();
    case "scale":
      return z.string().regex(/^(|10|[0-9])$/, "Pick a number from 0 to 10");
    case "table":
      return tableSchema(field);
    case "repeat":
      return z
        .array(partialStrict(field.fields.map((f) => [f.key, subFieldSchema(f)] as const)))
        .max(ANSWER_LIMITS.repeatItems, `No more than ${ANSWER_LIMITS.repeatItems} on one form`);
    default:
      return subFieldSchema(field);
  }
}

export function answersSchema(def: ClinicalFormDefinition) {
  return partialStrict(answerFields(def).map((f) => [f.key, fieldSchema(f)] as const)).superRefine(
    (value, ctx) => {
      if (new TextEncoder().encode(JSON.stringify(value)).length > ANSWER_LIMITS.totalBytes) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: "This form is too large to save" });
      }
    },
  );
}

export type ParsedAnswers = { ok: true; answers: ClinicalAnswers } | { ok: false; message: string };

/**
 * Validate what a client sent. The message names the field and the rule and
 * never repeats what was typed, so it is safe to show or pass around.
 */
export function parseAnswers(def: ClinicalFormDefinition, input: unknown): ParsedAnswers {
  const result = answersSchema(def).safeParse(input);
  if (result.success) return { ok: true, answers: result.data as ClinicalAnswers };
  const message = result.error.issues
    .slice(0, 5)
    .map((issue) => {
      const where = issue.path.join(".") || "answers";
      return `${where}: ${issue.code === "unrecognized_keys" ? "this form has no such field" : issue.message}`;
    })
    .join("; ");
  return { ok: false, message };
}

/**
 * One spelling of a set of answers, whatever order its keys arrived in — what
 * "has anything changed?" is asked against, on screen and on the server.
 */
export function stableStringify(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`;
  if (value && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${stableStringify(v)}`).join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}

/** The date that labels a form: its own date field when filled, else `fallback`. */
export function formDateFromAnswers(
  def: ClinicalFormDefinition,
  answers: ClinicalAnswers,
  fallback: string,
): string {
  const value = def.dateField ? answers[def.dateField] : undefined;
  return typeof value === "string" && isDateString(value) ? value : fallback;
}
