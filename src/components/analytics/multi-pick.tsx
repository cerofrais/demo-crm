"use client";

import * as React from "react";
import { ChevronDown } from "lucide-react";
import { Input } from "@/components/ui";
import { MAX_FILTER_VALUES } from "@/lib/analytics/schema";

export interface PickOption {
  value: string;
  label: string;
  hint?: string;
}

/** A collapsed list of tick boxes, with a search box once the list is long.
 *  Nothing ticked means no filter. */
export function MultiPick({
  label,
  options,
  selected,
  onChange,
  note,
}: {
  label: string;
  options: PickOption[];
  selected: readonly string[];
  onChange: (next: string[]) => void;
  note?: string;
}) {
  const [search, setSearch] = React.useState("");
  // A saved value that no lead carries any more still has to be un-tickable.
  const known = new Set(options.map((o) => o.value));
  const all: PickOption[] = [...options, ...selected.filter((v) => !known.has(v)).map((v) => ({ value: v, label: v }))];
  const needle = search.trim().toLowerCase();
  const shown = needle ? all.filter((o) => o.label.toLowerCase().includes(needle)) : all;
  const summary = selected.length
    ? selected.map((v) => all.find((o) => o.value === v)?.label ?? v).join(", ")
    : "Any";
  const full = selected.length >= MAX_FILTER_VALUES;

  return (
    <details className="rounded-md border border-border">
      <summary className="flex min-h-[44px] cursor-pointer list-none items-center gap-2 px-3 py-2 text-sm lg:min-h-[36px] [&::-webkit-details-marker]:hidden">
        <span className="shrink-0 font-medium">{label}</span>
        <span className="min-w-0 flex-1 truncate text-right text-muted-foreground" title={summary}>
          {summary}
        </span>
        <ChevronDown aria-hidden className="h-4 w-4 shrink-0 text-muted-foreground" />
      </summary>
      <div className="border-t border-border p-2">
        {all.length > 8 && (
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={`Search ${label.toLowerCase()}`}
            aria-label={`Search ${label}`}
            className="mb-2"
          />
        )}
        <div className="max-h-48 overflow-y-auto">
          {shown.map((o) => {
            const checked = selected.includes(o.value);
            return (
              <label key={o.value} className="flex min-h-[40px] cursor-pointer items-center gap-2 rounded px-1 text-sm hover:bg-secondary lg:min-h-[30px]">
                <input
                  type="checkbox"
                  checked={checked}
                  disabled={!checked && full}
                  onChange={() => onChange(checked ? selected.filter((v) => v !== o.value) : [...selected, o.value])}
                  className="h-4 w-4 accent-[hsl(var(--primary))]"
                />
                <span className="min-w-0 flex-1 break-words">{o.label}</span>
                {o.hint && <span className="text-xs tabular-nums text-muted-foreground">{o.hint}</span>}
              </label>
            );
          })}
          {shown.length === 0 && <p className="px-1 py-2 text-xs text-muted-foreground">Nothing to pick.</p>}
        </div>
        <div className="mt-1 flex items-center justify-between text-xs text-muted-foreground">
          <span>{full ? `At most ${MAX_FILTER_VALUES} can be ticked.` : note}</span>
          {selected.length > 0 && (
            <button type="button" className="px-1 py-1 underline" onClick={() => onChange([])}>
              Clear
            </button>
          )}
        </div>
      </div>
    </details>
  );
}
