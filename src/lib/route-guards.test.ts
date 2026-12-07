import { describe, expect, it } from "vitest";
import { readFileSync, existsSync } from "node:fs";
import { ROUTE_GUARDS } from "./rbac";

/**
 * Every permission-gated route must enforce its own permission.
 *
 * Middleware used to do this for all of them. It cannot any more: it runs on
 * the Edge, and the permission matrix is admin-editable and lives in the
 * database, so middleware would have gone on judging requests against the
 * permissions that shipped with the build — taking access away would appear
 * to work while granting it silently did nothing.
 *
 * Moving the check into each page makes one new failure possible: a page
 * that forgets. This is the test that stops that reaching production, and it
 * is why middleware's own comment points at it.
 */
describe("every guarded route guards itself", () => {
  for (const { prefix, perm } of ROUTE_GUARDS) {
    it(`${prefix} checks a permission in its page`, () => {
      const path = `src/app/(app)${prefix}/page.tsx`;
      expect(existsSync(path), `${path} is missing`).toBe(true);
      const src = readFileSync(path, "utf8");

      // Redirects somewhere when the check fails.
      expect(src, `${path} never redirects`).toMatch(/redirect\(/);

      // And the permission it names is one the route actually guards, so a
      // page cannot satisfy this test by checking some unrelated thing.
      const wanted = Array.isArray(perm) ? perm : [perm];
      expect(
        wanted.some((p) => src.includes(`"${p}"`)),
        `${path} does not mention any of: ${wanted.join(", ")}`,
      ).toBe(true);
    });
  }
});
