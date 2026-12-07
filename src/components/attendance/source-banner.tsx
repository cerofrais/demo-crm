import { AlertTriangle, Database, Radio } from "lucide-react";
import type { DataSource } from "@/lib/attendance/freshness";
import { cn } from "@/lib/utils";

/** "30 Oct, 2:45 pm" in the office's own time zone. */
export function formatIst(d: Date | null): string {
  if (!d) return "never";
  return new Intl.DateTimeFormat("en-IN", {
    timeZone: "Asia/Kolkata",
    day: "numeric",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  }).format(d);
}

/**
 * Says where the numbers on the page came from.
 *
 * Shown on EVERY attendance page, in all four states, because the dangerous
 * case is the quiet one: a figure that is hours old looks identical to a live
 * one unless the page says otherwise. Live gets a small unobtrusive line;
 * anything served from our own database says so in words, with the time it was
 * last updated; stale or empty data gets a warning treatment, because there
 * somebody is about to read a number that may no longer be true.
 *
 * `showError` is for readers who can act on it (admins/managers) — the
 * underlying failure ("login rejected") is not something to put in front of
 * everybody who opens the page.
 */
export function SourceBanner({ source, showError = false }: { source: DataSource; showError?: boolean }) {
  const problem = source.freshness === "stale" || source.freshness === "unavailable";
  const live = source.freshness === "live";
  const Icon = live ? Radio : problem ? AlertTriangle : Database;

  return (
    <div
      role={problem ? "alert" : "status"}
      className={cn(
        "flex items-start gap-2 rounded-lg border px-3 py-2 text-sm",
        live && "border-emerald-200 bg-emerald-50 text-emerald-800",
        source.freshness === "cached" && "border-sky-200 bg-sky-50 text-sky-800",
        problem && "border-amber-300 bg-amber-50 text-amber-900",
      )}
    >
      <Icon className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
      <div className="min-w-0">
        <p>
          {source.message}
          {source.syncedAt && !live && (
            <span className="ml-1 whitespace-nowrap opacity-80">(as of {formatIst(source.syncedAt)})</span>
          )}
        </p>
        {showError && source.error && !live && (
          <p className="mt-0.5 break-words text-xs opacity-80">Why: {source.error}</p>
        )}
      </div>
    </div>
  );
}
