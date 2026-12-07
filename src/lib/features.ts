import rawConfig from "../../config/features.json";

/**
 * Feature switches — one JSON file, one flag per feature, flip and redeploy.
 *
 * The contract the file promises, and the reason each piece is here:
 *
 *  • A flag that is OFF hides the feature's nav entry (navFor filters on it),
 *    refuses its pages, and stops its background jobs. Data is never touched,
 *    so flipping it back on restores the feature exactly as it was.
 *
 *  • An UNKNOWN flag name is OFF, not on. A typo in the JSON — or a feature
 *    somebody added in code and forgot to list — then hides itself instead of
 *    silently shipping. The opposite default would make the file decorative:
 *    everything would work whether or not it was listed, and nobody would
 *    notice until they tried to switch something off and it stayed on.
 *
 *  • Read at MODULE LOAD, not per request. The file ships inside the image
 *    and a redeploy is what applies a change, which is exactly what was
 *    asked for; it also means no per-request file read, and the flags are
 *    usable from client components because Next inlines the import.
 *
 * To add a feature: add its flag to config/features.json, add its name to
 * FeatureName below so the compiler can check call sites, and gate the nav
 * item (lib/rbac.ts NAV) plus the page itself.
 */

export type FeatureName =
  | "dashboard"
  | "leads"
  | "guests"
  | "tasks"
  | "health"
  | "packages"
  | "rooms"
  | "referrals"
  | "resources"
  | "reports"
  | "calls"
  | "activity"
  | "deletedLeads"
  | "aiAudit"
  | "askDatabase"
  | "users"
  | "permissions"
  | "whatsappNumbers"
  | "autoReply"
  | "broadcastStatus"
  | "leadAssignment"
  | "sheetCheck"
  | "messageTemplates"
  | "settings"
  | "attendance"
  | "analytics";

/** The flags as written in config/features.json. */
export const FEATURE_FLAGS: Readonly<Record<string, boolean>> = Object.freeze({
  ...(rawConfig.features as Record<string, boolean>),
});

/**
 * Is this feature switched on?
 *
 * Anything other than a literal `true` in the JSON is off — a missing key, a
 * null, a string "true" typed by hand. A feature is enabled only when
 * somebody deliberately wrote `true`.
 */
export function isFeatureEnabled(name: FeatureName): boolean {
  return FEATURE_FLAGS[name] === true;
}

/** Every feature that is currently on, for the settings screen and for logs. */
export function enabledFeatures(): string[] {
  return Object.entries(FEATURE_FLAGS)
    .filter(([, on]) => on === true)
    .map(([name]) => name)
    .sort();
}

/** Every feature that is currently off. Empty today — all 24 ship enabled. */
export function disabledFeatures(): string[] {
  return Object.keys(FEATURE_FLAGS)
    .filter((name) => FEATURE_FLAGS[name] !== true)
    .sort();
}
