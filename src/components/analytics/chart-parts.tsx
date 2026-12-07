"use client";

/** What every chart shares: its measured width, the tooltip and the legend. */
import * as React from "react";
import type { Bucket } from "@/lib/analytics/result";

/**
 * The container's width in pixels. Charts are drawn at their real size rather
 * than scaled with a viewBox, which on a phone would shrink the labels to
 * nothing along with the bars.
 */
export function useWidth<T extends HTMLElement>(): [React.RefObject<T>, number] {
  const ref = React.useRef<T>(null);
  const [width, setWidth] = React.useState(0);
  React.useEffect(() => {
    const el = ref.current;
    if (!el) return;
    setWidth(el.clientWidth);
    const observer = new ResizeObserver(() => setWidth(el.clientWidth));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  return [ref, width];
}

export interface TipRow {
  label: string;
  value: string;
  color?: string;
}

export interface Tip {
  x: number;
  y: number;
  title: string;
  rows: TipRow[];
}

export interface TipHandlers {
  onPointerEnter: (e: React.PointerEvent) => void;
  onPointerMove: (e: React.PointerEvent) => void;
  onPointerLeave: () => void;
  onFocus: (e: React.FocusEvent<Element>) => void;
  onBlur: () => void;
}

/**
 * One tooltip per chart. A mouse hovers it, a finger taps it, and the keyboard
 * gets it by focusing a mark.
 */
export function useTooltip() {
  const hostRef = React.useRef<HTMLDivElement>(null);
  const [tip, setTip] = React.useState<Tip | null>(null);

  const showAt = React.useCallback((clientX: number, clientY: number, title: string, rows: TipRow[]) => {
    const box = hostRef.current?.getBoundingClientRect();
    if (!box) return;
    setTip({ x: clientX - box.left, y: clientY - box.top, title, rows });
  }, []);
  const hide = React.useCallback(() => setTip(null), []);

  const bind = (title: string, rows: TipRow[]): TipHandlers => ({
    onPointerEnter: (e) => showAt(e.clientX, e.clientY, title, rows),
    onPointerMove: (e) => showAt(e.clientX, e.clientY, title, rows),
    onPointerLeave: hide,
    onFocus: (e) => {
      const r = e.currentTarget.getBoundingClientRect();
      showAt(r.left + r.width / 2, r.top, title, rows);
    },
    onBlur: hide,
  });

  return { hostRef, tip, showAt, hide, bind };
}

const TIP_WIDTH = 220;

/** Names come from the database (and some from public web forms), so they are
 *  rendered as React text, never as markup. */
export function ChartTooltip({ tip, hostWidth }: { tip: Tip | null; hostWidth: number }) {
  if (!tip) return null;
  const beside = tip.x + 12 + TIP_WIDTH > hostWidth ? tip.x - 12 - TIP_WIDTH : tip.x + 12;
  return (
    <div
      role="status"
      className="pointer-events-none absolute z-20 rounded-md border border-border bg-popover px-3 py-2 text-xs text-popover-foreground shadow-lg"
      style={{ left: Math.max(0, beside), top: Math.max(0, tip.y - 12), width: Math.min(TIP_WIDTH, hostWidth || TIP_WIDTH) }}
    >
      <div className="break-words text-muted-foreground">{tip.title}</div>
      <ul className="mt-1 space-y-0.5">
        {tip.rows.map((r, i) => (
          <li key={i} className="flex items-center gap-2">
            {r.color && <span aria-hidden className="h-0.5 w-3 shrink-0" style={{ background: r.color }} />}
            <span className="font-semibold tabular-nums">{r.value}</span>
            <span className="min-w-0 flex-1 truncate text-muted-foreground">{r.label}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function Legend({ items, colors }: { items: readonly Bucket[]; colors: Map<string, string> }) {
  return (
    <ul className="mb-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
      {items.map((s) => (
        <li key={s.key} className="flex min-w-0 items-center gap-1.5">
          <span aria-hidden className="h-2.5 w-2.5 shrink-0 rounded-sm" style={{ background: colors.get(s.key) }} />
          <span className="max-w-[14rem] truncate" title={s.label}>
            {s.label}
          </span>
        </li>
      ))}
    </ul>
  );
}
