-- Per-role permission lists, when an admin has changed them.
--
-- Empty on purpose: a role with no row uses the built-in list in
-- lib/rbac.ts, so every role keeps exactly the access it has today until an
-- administrator changes it.
CREATE TABLE "RolePermissionOverride" (
  "role"        TEXT NOT NULL,
  "permissions" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "updatedBy"   TEXT,
  "updatedAt"   TIMESTAMP(3) NOT NULL,
  CONSTRAINT "RolePermissionOverride_pkey" PRIMARY KEY ("role")
);
