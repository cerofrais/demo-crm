-- Per-column, per-role visibility for the leads board.
--
-- Empty on purpose: a stage with no row keeps the behaviour it has today
-- (canViewLeadStage in lib/rbac.ts), so nothing changes until an admin
-- configures a column on the Permissions page.
CREATE TABLE "StageVisibilityRule" (
  "stage"     "EnquiryStage" NOT NULL,
  "roles"     TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "updatedBy" TEXT,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "StageVisibilityRule_pkey" PRIMARY KEY ("stage")
);
