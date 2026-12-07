"use client";

import * as React from "react";
import { api } from "@/lib/client";
import type { WidgetResult } from "@/lib/analytics/result";
import type { Widget } from "@/lib/analytics/schema";

/** A dashboard has a dozen widgets and shares its database with the live CRM,
 *  so only a few are asked at a time. */
const MAX_IN_FLIGHT = 3;
let inFlight = 0;
const waiting: (() => void)[] = [];

async function queued<T>(task: () => Promise<T>): Promise<T> {
  if (inFlight >= MAX_IN_FLIGHT) await new Promise<void>((resolve) => waiting.push(resolve));
  else inFlight++;
  try {
    return await task();
  } finally {
    // Hand the slot straight to the next in line, if there is one.
    const next = waiting.shift();
    if (next) next();
    else inFlight--;
  }
}

export function askWidget(widget: Widget, full = false): Promise<WidgetResult> {
  return queued(() => api.post<WidgetResult>("/api/analytics/query", { widget, full }));
}

export interface WidgetAnswer {
  /** The last answer received, kept on screen while a new one is fetched, with
   *  the widget it answers so the two are never drawn mismatched. */
  answered: { widget: Widget; result: WidgetResult } | null;
  loading: boolean;
  error: string | null;
  reload: () => void;
}

/**
 * The answer for a widget; null asks nothing. Renaming or resizing a widget
 * doesn't change the question, so it doesn't refetch.
 */
export function useWidgetResult(widget: Widget | null, refreshKey = 0, delayMs = 0): WidgetAnswer {
  const question = widget ? JSON.stringify({ ...widget, id: "q", title: "q", size: "medium" }) : null;
  const [answered, setAnswered] = React.useState<WidgetAnswer["answered"]>(null);
  const [loading, setLoading] = React.useState(Boolean(widget));
  const [error, setError] = React.useState<string | null>(null);
  const [attempt, setAttempt] = React.useState(0);

  React.useEffect(() => {
    if (!question) {
      setLoading(false);
      return;
    }
    let stale = false;
    setLoading(true);
    const timer = setTimeout(async () => {
      const asked = JSON.parse(question) as Widget;
      try {
        const result = await askWidget(asked);
        if (stale) return;
        setAnswered({ widget: asked, result });
        setError(null);
      } catch (err) {
        if (stale) return;
        setError(err instanceof Error ? err.message : "Couldn't load this widget.");
      } finally {
        if (!stale) setLoading(false);
      }
    }, delayMs);
    return () => {
      stale = true;
      clearTimeout(timer);
    };
  }, [question, refreshKey, attempt, delayMs]);

  return { answered, loading, error, reload: () => setAttempt((a) => a + 1) };
}
