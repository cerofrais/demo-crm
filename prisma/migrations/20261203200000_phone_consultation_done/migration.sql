-- When the doctor held the phone consultation they asked for.
ALTER TABLE "Enquiry" ADD COLUMN "consultationDoneAt" TIMESTAMP(3),
ADD COLUMN "consultationDoneBySub" TEXT;

-- A saved role list replaces the built-in one entirely, so every saved list
-- that records doctor decisions gains the permission to mark one done.
UPDATE "RolePermissionOverride"
SET "permissions" = "permissions" || ARRAY['leads.consultationDone']
WHERE 'leads.doctorDecision' = ANY ("permissions")
  AND NOT 'leads.consultationDone' = ANY ("permissions");
