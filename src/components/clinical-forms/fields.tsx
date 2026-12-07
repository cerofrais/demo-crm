"use client";

/**
 * Every kind of clinical form field, drawn from the definition. Nothing here
 * knows about a particular form: a field added to definitions.ts appears on
 * screen without touching this file.
 */
import { useRef, useState } from "react";
import { ChevronDown, ChevronRight, Copy, Plus, Trash2 } from "lucide-react";
import { Button, Input, Select, Textarea } from "@/components/ui";
import { cn } from "@/lib/utils";
import { ANSWER_LIMITS } from "@/lib/clinical-forms/answers";
import {
  canCopyPrevious,
  entryDateKey,
  entryHasContent,
  entrySummary,
  newEntry,
} from "@/lib/clinical-forms/editor";
import type {
  ClinicalAnswer,
  ClinicalField,
  RepeatField,
  RepeatItem,
  StaticField,
  SubField,
  TableAnswer,
  TableField,
  YesNoAnswer,
  YesNoField,
} from "@/lib/clinical-forms/definitions";

const labelClass = "text-xs font-medium uppercase tracking-wide text-muted-foreground";

/** Fields that need the full width of the page. */
const isWide = (field: ClinicalField) =>
  field.type !== "text" && field.type !== "number" && field.type !== "date" && field.type !== "time" && field.type !== "choice";

// ── Tick boxes ────────────────────────────────────────────────────────────

/** A tappable option. Sized for a finger on a tablet, tighter on a laptop. */
function Chip({
  on,
  disabled,
  onClick,
  children,
  className,
}: {
  on: boolean;
  disabled: boolean;
  onClick: () => void;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <button
      type="button"
      aria-pressed={on}
      disabled={disabled}
      onClick={onClick}
      className={cn(
        "min-h-[40px] rounded-full border px-3 py-1 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring lg:min-h-[32px] lg:text-xs",
        on
          ? "border-brand-500 bg-brand-500 text-white"
          : "border-border bg-background text-muted-foreground enabled:hover:bg-secondary",
        // Read-only: the ticked ones must stay perfectly legible.
        disabled && !on && "opacity-50",
        className,
      )}
    >
      {children}
    </button>
  );
}

function GroupLabel({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children?: React.ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-baseline justify-between gap-x-3">
      <span className={labelClass}>{label}</span>
      {children}
      {hint && <span className="w-full text-xs text-muted-foreground">{hint}</span>}
    </div>
  );
}

// ── Single values and ticks ───────────────────────────────────────────────

function SubFieldInput({
  field,
  value,
  onChange,
  readOnly,
}: {
  field: SubField;
  value: string | string[] | undefined;
  onChange: (v: string | string[]) => void;
  readOnly: boolean;
}) {
  if (field.type === "multi") {
    const ticked = Array.isArray(value) ? value : [];
    return (
      <div className="space-y-1.5" role="group" aria-label={field.label}>
        <GroupLabel label={field.label} hint={field.hint}>
          {ticked.length > 0 && (
            <span className="text-xs text-muted-foreground">
              {ticked.length} ticked
              {!readOnly && (
                <button type="button" onClick={() => onChange([])} className="ml-2 text-brand-700 hover:underline">
                  Clear
                </button>
              )}
            </span>
          )}
        </GroupLabel>
        <div className="flex flex-wrap gap-1.5">
          {field.options.map((option) => {
            const on = ticked.includes(option);
            return (
              <Chip
                key={option}
                on={on}
                disabled={readOnly}
                // Kept in the order the paper prints them, not the order tapped.
                onClick={() =>
                  onChange(field.options.filter((o) => (o === option ? !on : ticked.includes(o))))
                }
              >
                {option}
              </Chip>
            );
          })}
        </div>
      </div>
    );
  }

  const text = typeof value === "string" ? value : "";

  if (field.type === "choice") {
    return (
      <div className="space-y-1.5" role="group" aria-label={field.label}>
        <GroupLabel label={field.label} hint={field.hint} />
        <div className="flex flex-wrap gap-1.5">
          {field.options.map((option) => (
            <Chip key={option} on={text === option} disabled={readOnly} onClick={() => onChange(text === option ? "" : option)}>
              {option}
            </Chip>
          ))}
        </div>
      </div>
    );
  }

  return (
    <label className="block space-y-1">
      <span className={labelClass}>{field.label}</span>
      {field.hint && <span className="block text-xs text-muted-foreground">{field.hint}</span>}
      {field.type === "textarea" ? (
        <Textarea
          value={text}
          readOnly={readOnly}
          maxLength={ANSWER_LIMITS.textarea}
          rows={Math.min(8, Math.max(2, text.split("\n").length))}
          className="min-h-[60px]"
          onChange={(e) => onChange(e.target.value)}
        />
      ) : (
        <Input
          type={field.type === "date" || field.type === "time" ? field.type : "text"}
          inputMode={field.type === "number" ? "decimal" : undefined}
          value={text}
          readOnly={readOnly}
          disabled={readOnly && (field.type === "date" || field.type === "time")}
          maxLength={field.type === "number" ? ANSWER_LIMITS.number : ANSWER_LIMITS.text}
          onChange={(e) => onChange(e.target.value)}
        />
      )}
    </label>
  );
}

function YesNoInput({
  field,
  value,
  onChange,
  readOnly,
}: {
  field: YesNoField;
  value: YesNoAnswer;
  onChange: (v: YesNoAnswer) => void;
  readOnly: boolean;
}) {
  return (
    <div className="space-y-2 border-b border-border/60 pb-3" role="group" aria-label={field.label}>
      <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
        <span className="text-sm text-foreground">{field.label}</span>
        <div className="flex shrink-0 gap-1.5">
          {(["yes", "no"] as const).map((option) => (
            <Chip
              key={option}
              on={value.answer === option}
              disabled={readOnly}
              className="min-w-[64px]"
              onClick={() => onChange({ ...value, answer: value.answer === option ? "" : option })}
            >
              {option === "yes" ? "Yes" : "No"}
            </Chip>
          ))}
        </div>
      </div>
      {field.detailLabel && (value.answer !== "" || value.detail !== "") && (
        <Input
          value={value.detail}
          readOnly={readOnly}
          maxLength={ANSWER_LIMITS.detail}
          aria-label={`${field.label} — ${field.detailLabel}`}
          placeholder={field.detailLabel}
          onChange={(e) => onChange({ ...value, detail: e.target.value })}
        />
      )}
    </div>
  );
}

function ScaleInput({
  label,
  value,
  onChange,
  readOnly,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  readOnly: boolean;
}) {
  return (
    <div className="space-y-1.5" role="group" aria-label={`${label}, 0 to 10`}>
      <GroupLabel label={label}>
        <span className="text-xs text-muted-foreground">0 = no pain · 10 = worst</span>
      </GroupLabel>
      <div className="grid max-w-xl grid-cols-6 gap-1.5 sm:grid-cols-11">
        {Array.from({ length: 11 }, (_, n) => String(n)).map((n) => (
          <Chip key={n} on={value === n} disabled={readOnly} className="rounded-md px-0" onClick={() => onChange(value === n ? "" : n)}>
            {n}
          </Chip>
        ))}
      </div>
    </div>
  );
}

function TableInput({
  field,
  value,
  onChange,
  readOnly,
}: {
  field: TableField;
  value: TableAnswer;
  onChange: (v: TableAnswer) => void;
  readOnly: boolean;
}) {
  const set = (row: string, column: string, v: string) =>
    onChange({ ...value, [row]: { ...value[row], [column]: v } });

  return (
    <div className="space-y-1.5">
      <GroupLabel label={field.label} hint={field.hint} />
      {/* Scrolls sideways on a phone rather than squeezing the boxes shut. */}
      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-sm">
          <thead>
            <tr>
              <th className="w-24" aria-label="Row" />
              {field.columns.map((c) => (
                <th key={c.key} className="px-1 pb-1 text-left text-xs font-medium text-muted-foreground">
                  {c.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {field.rows.map((row) => (
              <tr key={row.key}>
                <th scope="row" className="py-1 pr-2 text-left text-sm font-medium text-foreground">
                  {row.label}
                </th>
                {field.columns.map((column) => {
                  const cell = value[row.key]?.[column.key] ?? "";
                  const name = `${field.label}, ${row.label}, ${column.label}`;
                  return (
                    <td key={column.key} className="min-w-[110px] p-1">
                      {column.options ? (
                        <Select aria-label={name} value={cell} disabled={readOnly} onChange={(e) => set(row.key, column.key, e.target.value)}>
                          <option value="">—</option>
                          {column.options.map((o) => (
                            <option key={o} value={o}>
                              {o}
                            </option>
                          ))}
                        </Select>
                      ) : (
                        <Input
                          aria-label={name}
                          value={cell}
                          readOnly={readOnly}
                          maxLength={ANSWER_LIMITS.text}
                          onChange={(e) => set(row.key, column.key, e.target.value)}
                        />
                      )}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

// ── Repeating entries ─────────────────────────────────────────────────────

/** Short rows (manual muscle testing) are not worth folding away. */
const folds = (field: RepeatField) => field.fields.length > 2;

function RepeatInput({
  field,
  value,
  onChange,
  readOnly,
  today,
}: {
  field: RepeatField;
  value: RepeatItem[];
  onChange: (v: RepeatItem[]) => void;
  readOnly: boolean;
  today: string;
}) {
  // A steady identity for each entry, so removing one does not fold or unfold
  // its neighbours.
  const nextId = useRef(value.length);
  const [ids, setIds] = useState(() => value.map((_, i) => i));
  // Only the latest entry starts open: a long stay is a long list.
  const [open, setOpen] = useState(() => new Set(value.length ? [value.length - 1] : []));
  const cards = useRef(new Map<number, HTMLDivElement>());

  const full = value.length >= ANSWER_LIMITS.repeatItems;
  const dated = entryDateKey(field) !== null;
  const name = field.itemName;

  function add(copy: boolean) {
    const id = nextId.current++;
    setIds((list) => [...list, id]);
    setOpen(new Set([id]));
    onChange([...value, newEntry(field, today, copy ? value[value.length - 1] : undefined)]);
    requestAnimationFrame(() => cards.current.get(id)?.scrollIntoView({ behavior: "smooth", block: "start" }));
  }

  function remove(index: number) {
    const summary = entrySummary(field, value[index]);
    if (
      entryHasContent(field, value[index]) &&
      !window.confirm(`Remove ${name} ${index + 1}${summary.when ? ` (${summary.when})` : ""} and what is written in it?`)
    ) {
      return;
    }
    setIds((list) => list.filter((_, i) => i !== index));
    onChange(value.filter((_, i) => i !== index));
  }

  const toggle = (id: number) =>
    setOpen((current) => {
      const next = new Set(current);
      if (!next.delete(id)) next.add(id);
      return next;
    });

  const addButtons = !readOnly && (
    <div className="flex flex-wrap gap-2">
      <Button type="button" variant="secondary" onClick={() => add(false)} disabled={full}>
        <Plus className="h-4 w-4" />
        {dated ? `Add today's ${name}` : `Add ${name}`}
      </Button>
      {canCopyPrevious(field) && value.length > 0 && (
        <Button type="button" variant="outline" onClick={() => add(true)} disabled={full}>
          <Copy className="h-4 w-4" />
          Add today with the same ticks
        </Button>
      )}
      {full && <span className="self-center text-xs text-muted-foreground">This sheet is full — start a new form.</span>}
    </div>
  );

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className={labelClass}>
          {field.label} {value.length > 0 && `(${value.length})`}
        </span>
        {value.length > 1 && addButtons}
      </div>
      {value.length === 0 && <p className="text-sm text-muted-foreground">Nothing added yet.</p>}
      {value.map((entry, index) => {
        const id = ids[index] ?? index;
        const expanded = !folds(field) || open.has(id);
        const summary = entrySummary(field, entry);
        const heading = `${name.charAt(0).toUpperCase()}${name.slice(1)} ${index + 1}`;
        return (
          <div
            key={id}
            ref={(el) => {
              if (el) cards.current.set(id, el);
              else cards.current.delete(id);
            }}
            className="scroll-mt-40 rounded-lg border border-border"
          >
            <div className="flex items-center gap-1 pr-1">
              {folds(field) ? (
                <button
                  type="button"
                  onClick={() => toggle(id)}
                  aria-expanded={expanded}
                  className="flex min-h-[44px] min-w-0 flex-1 items-center gap-2 px-3 text-left"
                >
                  {expanded ? <ChevronDown className="h-4 w-4 shrink-0" /> : <ChevronRight className="h-4 w-4 shrink-0" />}
                  <span className="shrink-0 text-sm font-semibold">{heading}</span>
                  {summary.when && <span className="shrink-0 text-sm text-muted-foreground">{summary.when}</span>}
                  {!expanded && <span className="truncate text-xs text-muted-foreground">{summary.what}</span>}
                </button>
              ) : (
                <span className="flex min-h-[44px] flex-1 items-center px-3 text-sm font-semibold">{heading}</span>
              )}
              {!readOnly && (
                <button
                  type="button"
                  onClick={() => remove(index)}
                  aria-label={`Remove ${heading}`}
                  title={`Remove ${heading}`}
                  className="flex h-11 w-11 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              )}
            </div>
            {expanded && (
              <div className="grid grid-cols-2 gap-3 border-t border-border p-3 lg:grid-cols-4">
                {field.fields.map((sub) => (
                  <div
                    key={sub.key}
                    className={cn(
                      (sub.type === "textarea" || sub.type === "multi" || sub.type === "choice") &&
                        "col-span-2 lg:col-span-4",
                    )}
                  >
                    <SubFieldInput
                      field={sub}
                      value={entry[sub.key]}
                      readOnly={readOnly}
                      onChange={(v) => onChange(value.map((e, i) => (i === index ? { ...e, [sub.key]: v } : e)))}
                    />
                  </div>
                ))}
              </div>
            )}
          </div>
        );
      })}
      {addButtons}
    </div>
  );
}

// ── Printed text ──────────────────────────────────────────────────────────

function StaticText({ field }: { field: StaticField }) {
  // Long consents start folded, so they do not stand between a doctor and the
  // next box; one tap shows the guest exactly what the paper says.
  const long = field.body.join(" ").length > 600;
  return (
    <details open={!long} className="rounded-lg border border-border bg-secondary/40 px-3 py-2">
      <summary className="min-h-[32px] cursor-pointer select-none py-1 text-sm font-medium text-foreground">
        {field.label}
        {long && <span className="ml-2 text-xs font-normal text-muted-foreground">(tap to read)</span>}
      </summary>
      <div className="space-y-2 pb-1 pt-1 text-sm leading-relaxed text-muted-foreground">
        {field.body.map((paragraph, i) => (
          <p key={i}>{paragraph}</p>
        ))}
      </div>
    </details>
  );
}

// ── The one the editor uses ───────────────────────────────────────────────

export function ClinicalFieldInput({
  field,
  value,
  onChange,
  readOnly,
  today,
}: {
  field: ClinicalField;
  value: ClinicalAnswer | undefined;
  onChange: (v: ClinicalAnswer) => void;
  readOnly: boolean;
  /** "yyyy-mm-dd" in IST, for dating a new entry. */
  today: string;
}) {
  let control: React.ReactNode;
  switch (field.type) {
    case "static":
      control = <StaticText field={field} />;
      break;
    case "yesno":
      control = (
        <YesNoInput
          field={field}
          value={{ answer: "", detail: "", ...(value as Partial<YesNoAnswer> | undefined) }}
          onChange={onChange}
          readOnly={readOnly}
        />
      );
      break;
    case "scale":
      control = <ScaleInput label={field.label} value={(value as string) ?? ""} onChange={onChange} readOnly={readOnly} />;
      break;
    case "table":
      control = <TableInput field={field} value={(value as TableAnswer) ?? {}} onChange={onChange} readOnly={readOnly} />;
      break;
    case "repeat":
      control = (
        <RepeatInput field={field} value={(value as RepeatItem[]) ?? []} onChange={onChange} readOnly={readOnly} today={today} />
      );
      break;
    default:
      control = (
        <SubFieldInput field={field} value={value as string | string[] | undefined} onChange={onChange} readOnly={readOnly} />
      );
  }
  return <div className={cn("min-w-0", isWide(field) && "md:col-span-2")}>{control}</div>;
}
