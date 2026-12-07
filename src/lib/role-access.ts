/**
 * Capabilities an admin can hand out without a deploy.
 *
 * These are business choices, not security boundaries: who is allowed to use
 * a tool everyone can already reach, rather than who may see a guest's health
 * record. They live apart from the RBAC matrix on purpose — `can()` in
 * rbac.ts is synchronous and called from middleware, every route and the
 * client, so making the permission table itself database-backed would mean an
 * async check in a hundred places for the sake of a handful of toggles.
 *
 * A key with no stored row uses the default below, so nothing changes until
 * an admin changes it.
 */
import { prisma } from "./prisma";
import { logger } from "./logger";
import { ALL_ROLES, can, type AppRole } from "./rbac";

/** Always allowed, whatever the stored row says. */
export const ALWAYS_ALLOWED_ROLE: AppRole = "ADMIN";

export interface RoleAccessKeyMeta {
  key: string;
  label: string;
  description: string;
  /** What the roles list starts as, and what "reset" goes back to. */
  defaultRoles: AppRole[];
}

/**
 * Who may see and send Meta's approved WhatsApp templates.
 *
 * Was `messaging.send AND guests.view`, which looked reasonable and quietly
 * excluded exactly one role: Sales holds messaging.send but deliberately not
 * the Guests directory, so the one team sending the most WhatsApp got "You
 * cannot view message templates". The two questions were never related —
 * reading the guest directory and using an approved template are different
 * things — and now that the official number carries the bulk of outbound,
 * everyone who can message should be able to reach them.
 */
export const WHATSAPP_META_TEMPLATES = "whatsapp.metaTemplates";

export const ROLE_ACCESS_KEYS: RoleAccessKeyMeta[] = [
  {
    key: WHATSAPP_META_TEMPLATES,
    label: "Use WhatsApp templates",
    description:
      "See and send Meta's approved templates from the official number. Everyone who can send a message, by default — a template is the only thing that reaches a guest who has been quiet for 24 hours.",
    // Everyone who can send a WhatsApp message at all. Viewer is excluded by
    // having no send permission, not by this list.
    defaultRoles: ALL_ROLES.filter((r) => can([r], "messaging.send")),
  },
];

export type RoleAccess = Record<string, AppRole[]>;

function metaFor(key: string): RoleAccessKeyMeta | undefined {
  return ROLE_ACCESS_KEYS.find((k) => k.key === key);
}

/** The roles in force for a key: the stored row, or the default. */
export function rolesFor(access: RoleAccess, key: string): AppRole[] {
  const roles = access[key] ?? metaFor(key)?.defaultRoles ?? [];
  return roles.includes(ALWAYS_ALLOWED_ROLE) ? roles : [...roles, ALWAYS_ALLOWED_ROLE];
}

/** May someone holding `roles` use this capability? */
export function hasRoleAccess(access: RoleAccess, roles: AppRole[], key: string): boolean {
  if (roles.includes(ALWAYS_ALLOWED_ROLE)) return true;
  const allowed = rolesFor(access, key);
  return roles.some((r) => allowed.includes(r));
}

// ---------------------------------------------------------------------------
// Loading
// ---------------------------------------------------------------------------

/** Read once and held briefly — see the same reasoning in stage-visibility.ts. */
const TTL_MS = 30_000;
let cached: { value: RoleAccess; at: number } | null = null;

export async function loadRoleAccess(): Promise<RoleAccess> {
  if (cached && Date.now() - cached.at < TTL_MS) return cached.value;
  try {
    const rows = await prisma.roleAccessSetting.findMany();
    const value: RoleAccess = {};
    for (const row of rows) {
      // A role removed from the product must not keep a capability open
      // through a stale row nobody can see on the page.
      value[row.key] = row.roles.filter((r): r is AppRole => (ALL_ROLES as string[]).includes(r));
    }
    cached = { value, at: Date.now() };
    return value;
  } catch (err) {
    // The page must render. Falling back to the defaults is the behaviour
    // this had before the table existed.
    logger.error({ err }, "role access: falling back to defaults");
    return cached?.value ?? {};
  }
}

export function invalidateRoleAccess(): void {
  cached = null;
}

/** hasRoleAccess, reading the current settings. */
export async function canUseFeature(roles: AppRole[], key: string): Promise<boolean> {
  return hasRoleAccess(await loadRoleAccess(), roles, key);
}
