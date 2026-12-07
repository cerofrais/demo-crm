import { describe, expect, it } from "vitest";
import {
  ALWAYS_ALLOWED_ROLE,
  ROLE_ACCESS_KEYS,
  WHATSAPP_META_TEMPLATES,
  hasRoleAccess,
  rolesFor,
} from "./role-access";
import { ALL_ROLES, can } from "./rbac";

describe("WhatsApp template access", () => {
  it("defaults to everyone who can send a message", () => {
    // The bug this replaced: the check was `messaging.send AND guests.view`,
    // which excluded exactly one role — Sales holds the first and
    // deliberately not the second, so the team sending the most WhatsApp got
    // "You cannot view message templates".
    const defaults = ROLE_ACCESS_KEYS.find((k) => k.key === WHATSAPP_META_TEMPLATES)!.defaultRoles;
    expect(defaults).toContain("SALES");
    for (const role of ALL_ROLES) {
      expect(defaults.includes(role), role).toBe(can([role], "messaging.send"));
    }
  });

  it("leaves out the roles that cannot send at all", () => {
    expect(hasRoleAccess({}, ["VIEWER"], WHATSAPP_META_TEMPLATES)).toBe(false);
  });

  it("lets every sending role through on the defaults", () => {
    for (const role of ALL_ROLES.filter((r) => can([r], "messaging.send"))) {
      expect(hasRoleAccess({}, [role], WHATSAPP_META_TEMPLATES), role).toBe(true);
    }
  });
});

describe("hasRoleAccess", () => {
  const access = { [WHATSAPP_META_TEMPLATES]: ["MANAGER" as const] };

  it("uses a stored row in place of the default", () => {
    expect(hasRoleAccess(access, ["MANAGER"], WHATSAPP_META_TEMPLATES)).toBe(true);
    expect(hasRoleAccess(access, ["SALES"], WHATSAPP_META_TEMPLATES)).toBe(false);
  });

  it("treats an empty row as 'nobody but an admin'", () => {
    // Distinct from a MISSING row, which means "use the default".
    const locked = { [WHATSAPP_META_TEMPLATES]: [] };
    expect(hasRoleAccess(locked, ["MANAGER"], WHATSAPP_META_TEMPLATES)).toBe(false);
    expect(hasRoleAccess(locked, ["ADMIN"], WHATSAPP_META_TEMPLATES)).toBe(true);
  });

  it("never locks an admin out, however the row is set", () => {
    expect(rolesFor({ [WHATSAPP_META_TEMPLATES]: [] }, WHATSAPP_META_TEMPLATES)).toContain(
      ALWAYS_ALLOWED_ROLE,
    );
  });

  it("lets any one of several roles grant it", () => {
    expect(hasRoleAccess(access, ["SALES", "MANAGER"], WHATSAPP_META_TEMPLATES)).toBe(true);
  });

  it("refuses a key nobody has defined", () => {
    expect(hasRoleAccess({}, ["MANAGER"], "not.a.key")).toBe(false);
    expect(hasRoleAccess({}, ["ADMIN"], "not.a.key")).toBe(true);
  });
});
