-- Front Office and Sales see and manage Rooms. A saved role list replaces the
-- built-in one entirely, so theirs are added to as well.
UPDATE "RolePermissionOverride"
SET "permissions" = "permissions" || ARRAY['rooms.view']
WHERE "role" IN ('RECEPTION', 'SALES') AND NOT 'rooms.view' = ANY ("permissions");

UPDATE "RolePermissionOverride"
SET "permissions" = "permissions" || ARRAY['rooms.manage']
WHERE "role" IN ('RECEPTION', 'SALES') AND NOT 'rooms.manage' = ANY ("permissions");

-- Invoices: GST at 18%, and the business's GSTIN where none has been entered.
-- Bank details are entered on Rooms → Billing settings.
ALTER TABLE "BillingSettings" ALTER COLUMN "gstRatePct" SET DEFAULT 18;
UPDATE "BillingSettings" SET "gstRatePct" = 18;
UPDATE "BillingSettings" SET "gstin" = '36ABBCS3695N1ZO' WHERE "gstin" = '';
