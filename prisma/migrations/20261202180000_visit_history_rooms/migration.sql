-- Visit History gains the room, and mirrors room bookings.
ALTER TABLE "VisitRecord"
  ADD COLUMN "roomCode" TEXT,
  ADD COLUMN "roomCategory" "RoomCategory",
  ADD COLUMN "stayId" TEXT,
  ADD COLUMN "stayRole" TEXT,
  ADD COLUMN "beforeStay" JSONB,
  ADD COLUMN "editedAt" TIMESTAMP(3),
  ADD COLUMN "editedByName" TEXT;

CREATE UNIQUE INDEX "VisitRecord_stayId_stayRole_key" ON "VisitRecord"("stayId", "stayRole");

ALTER TABLE "VisitRecord" ADD CONSTRAINT "VisitRecord_stayId_fkey"
  FOREIGN KEY ("stayId") REFERENCES "Stay"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Correcting a row is Administrator and Manager by default. A saved role list
-- replaces the built-in one, so a customised one of those two needs it added.
UPDATE "RolePermissionOverride"
SET "permissions" = "permissions" || ARRAY['visits.edit']
WHERE "role" IN ('ADMIN', 'MANAGER')
  AND 'visits.view' = ANY ("permissions")
  AND NOT 'visits.edit' = ANY ("permissions");
