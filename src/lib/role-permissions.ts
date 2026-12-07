/**
 * Loading the admin-edited permission matrix into rbac.ts.
 *
 * `can()` has to stay synchronous — it is called from about a hundred and
 * twenty server files, and from middleware — so the matrix is hydrated into
 * a module-level value before a request is authorized rather than awaited at
 * each check. auth() does that, and every page and API guard goes through
 * it.
 *
 * ADMIN is never overridable; see setPermissionOverrides.
 */
import { prisma } from "./prisma";
import { logger } from "./logger";
import {
  ALL_ROLES,
  defaultPermissionsFor,
  setPermissionOverrides,
  type AppRole,
  type Permission,
} from "./rbac";

/**
 * Every permission that exists, taken from the built-in matrix rather than a
 * list kept beside it — `Permission` is a compile-time union with no runtime
 * form, and a second hand-written list would drift. A permission granted to
 * no role by default is not a thing: permissions-catalog.test asserts it.
 */
const KNOWN_PERMISSIONS = new Set<string>(ALL_ROLES.flatMap((r) => defaultPermissionsFor(r)));

/**
 * How long a hydration is trusted.
 *
 * Short: this decides who can do what, and an admin who removes a permission
 * expects it gone, not gone in a minute. Still long enough that a burst of
 * requests costs one query — every authorized request passes through here.
 */
const TTL_MS = 10_000;
let loadedAt = 0;
let inFlight: Promise<void> | null = null;

/** Drop anything that is not a role, or not a permission we still define. */
function clean(role: string, permissions: string[]): [AppRole, Permission[]] | null {
  if (!(ALL_ROLES as string[]).includes(role)) return null;
  const valid = permissions.filter((p): p is Permission => KNOWN_PERMISSIONS.has(p));
  return [role as AppRole, valid];
}

async function hydrate(): Promise<void> {
  try {
    const rows = await prisma.rolePermissionOverride.findMany();
    const next: Partial<Record<AppRole, Permission[]>> = {};
    for (const row of rows) {
      const parsed = clean(row.role, row.permissions);
      // A role or permission removed from the product must not linger here:
      // it cannot be seen on the page, so it could never be taken back.
      if (parsed) next[parsed[0]] = parsed[1];
    }
    setPermissionOverrides(next);
    loadedAt = Date.now();
  } catch (err) {
    // Leave whatever is already loaded in place — falling back to the
    // built-in matrix on a blip would silently hand back permissions an
    // admin had taken away.
    logger.error({ err }, "role permissions: hydration failed, keeping the last known matrix");
  }
}

/**
 * Make sure `can()` is reading the current matrix. Cheap and idempotent:
 * inside the TTL it returns immediately, and concurrent callers share one
 * query rather than each firing their own.
 */
export async function loadPermissionMatrix(): Promise<void> {
  if (Date.now() - loadedAt < TTL_MS) return;
  if (!inFlight) {
    inFlight = hydrate().finally(() => {
      inFlight = null;
    });
  }
  await inFlight;
}

/** Called after a write so the next request sees it without waiting out the TTL. */
export function invalidatePermissionMatrix(): void {
  loadedAt = 0;
}
