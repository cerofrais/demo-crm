-- Admin-editable "which roles may do this" settings.
--
-- Empty on purpose: a key with no row uses the default in lib/role-access.ts,
-- so behaviour only changes once an admin actually changes it.
CREATE TABLE "RoleAccessSetting" (
  "key"       TEXT NOT NULL,
  "roles"     TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "updatedBy" TEXT,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "RoleAccessSetting_pkey" PRIMARY KEY ("key")
);
