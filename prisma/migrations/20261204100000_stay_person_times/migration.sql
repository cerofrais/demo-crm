-- Each person in a room can have their own booked dates, and when they
-- actually arrived and left is kept apart from what was booked.
ALTER TABLE "Stay"
ADD COLUMN "guestCheckIn" TIMESTAMP(3),
ADD COLUMN "guestCheckOut" TIMESTAMP(3),
ADD COLUMN "companionCheckIn" TIMESTAMP(3),
ADD COLUMN "companionCheckOut" TIMESTAMP(3),
ADD COLUMN "guestArrivedAt" TIMESTAMP(3),
ADD COLUMN "guestLeftAt" TIMESTAMP(3),
ADD COLUMN "companionArrivedAt" TIMESTAMP(3),
ADD COLUMN "companionLeftAt" TIMESTAMP(3),
ADD COLUMN "reference" TEXT NOT NULL DEFAULT 'Direct';

-- Stays checked in before now were checked in as a room: both people with it.
UPDATE "Stay"
SET "guestArrivedAt" = "checkedInAt",
    "guestLeftAt" = "checkedOutAt",
    "companionArrivedAt" = CASE WHEN "occupancy" = 'double' THEN "checkedInAt" END,
    "companionLeftAt" = CASE WHEN "occupancy" = 'double' THEN "checkedOutAt" END
WHERE "checkedInAt" IS NOT NULL;
