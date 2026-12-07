-- A stay can now be a plain record of a past stay (no lead behind it), and a
-- double room's second occupant is a guest record of their own.
-- Every change is additive or loosens a constraint: existing rows are untouched.

-- Past-stay records have no lead.
ALTER TABLE "Stay" ALTER COLUMN "enquiryId" DROP NOT NULL;

-- Second occupant as a guest, linked through the stay.
ALTER TABLE "Stay" ADD COLUMN "companionGuestId" TEXT;
CREATE INDEX "Stay_companionGuestId_idx" ON "Stay"("companionGuestId");
ALTER TABLE "Stay" ADD CONSTRAINT "Stay_companionGuestId_fkey"
  FOREIGN KEY ("companionGuestId") REFERENCES "Guest"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- A stay entered only as a record: no invoice, payments or client email.
ALTER TABLE "Stay" ADD COLUMN "recordOnly" BOOLEAN NOT NULL DEFAULT false;
