import { teamOfficeConfig } from "./config";

/**
 * Where the numbers on screen came from, and whether to trust them as current.
 *
 * The requirement this implements: when TeamOffice cannot be reached we serve
 * our own mirror, and we SAY SO. A silent fallback is the dangerous version —
 * an attendance figure that is quietly eight hours old looks exactly like a
 * live one, and somebody acts on it.
 *
 * So every attendance response carries a DataSource, every page renders it,
 * and the wording distinguishes three genuinely different situations:
 *   • live        — fetched from TeamOffice just now.
 *   • cached      — from our tables, and the last sync was recent enough that
 *                   the numbers are probably still right.
 *   • stale       — from our tables, and the last sync is older than
 *                   staleAfterMinutes. Shown with the age, because "how old"
 *                   is the only thing that makes it actionable.
 *   • unavailable — from our tables, and there has never been a successful
 *                   sync. Nothing here can be trusted as attendance.
 */
export type DataFreshness = "live" | "cached" | "stale" | "unavailable";

export interface DataSource {
  freshness: DataFreshness;
  /** When the data on screen was last known to match TeamOffice. */
  syncedAt: Date | null;
  /** Why we fell back, when we did — shown to admins, not to everyone. */
  error: string | null;
  /** One sentence for the banner. Always safe to show to any reader. */
  message: string;
}

/** Minutes between two instants, rounded. */
function minutesSince(then: Date, now: Date): number {
  return Math.round((now.getTime() - then.getTime()) / 60000);
}

/** "3 hours ago", "just now" — the age of the mirror, in words. */
export function describeAge(syncedAt: Date, now: Date = new Date()): string {
  const mins = minutesSince(syncedAt, now);
  if (mins < 2) return "just now";
  if (mins < 60) return `${mins} minutes ago`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return hours === 1 ? "an hour ago" : `${hours} hours ago`;
  const days = Math.round(hours / 24);
  return days === 1 ? "yesterday" : `${days} days ago`;
}

/** The source descriptor for data read straight from TeamOffice. */
export function liveSource(): DataSource {
  return {
    freshness: "live",
    syncedAt: new Date(),
    error: null,
    message: "Live from TeamOffice.",
  };
}

/**
 * The source descriptor for data served from our own tables.
 *
 * `lastSyncAt` is the last SUCCESSFUL sync, not the last attempt — an hour of
 * failing ticks must not make week-old data look fresh.
 */
export function cachedSource(lastSyncAt: Date | null, error?: string | null, now: Date = new Date()): DataSource {
  if (!lastSyncAt) {
    return {
      freshness: "unavailable",
      syncedAt: null,
      error: error ?? null,
      message:
        "TeamOffice has never synced successfully, so there is no attendance data to show. Nothing here is current.",
    };
  }
  const age = minutesSince(lastSyncAt, now);
  const stale = age > teamOfficeConfig.staleAfterMinutes;
  return {
    freshness: stale ? "stale" : "cached",
    syncedAt: lastSyncAt,
    error: error ?? null,
    message: stale
      ? `TeamOffice could not be reached. Showing data saved in our own database, last updated ${describeAge(lastSyncAt, now)} — it may be out of date.`
      : `Showing data saved in our own database, last updated ${describeAge(lastSyncAt, now)}.`,
  };
}

/** Should the banner demand attention rather than just inform? Stale and
 *  unavailable are problems; live and cached are normal operation. */
export function isProblem(source: DataSource): boolean {
  return source.freshness === "stale" || source.freshness === "unavailable";
}
